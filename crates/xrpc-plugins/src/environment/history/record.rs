//! What djay keeps in its library. Each record is an object in one of two
//! formats: a keyed archive of Apple, or "TSAF", a format of djay itself. The
//! latter has no documentation. Others have worked out most of it:
//! <https://github.com/ArloL/tsaf-parser/blob/main/TSAF.md> and
//! <https://github.com/chrisle/djay-connect>.

use std::{collections::BTreeMap, io::Cursor};

use plist::{Dictionary, Uid};

pub type Fields = BTreeMap<String, Field>;

#[derive(Debug, Clone, PartialEq)]
pub enum Field {
    Text(String),
    Number(f64),
    List(Vec<Field>),
    Object(Fields),
    /// Binary data, or nothing.
    Empty,
}

impl Field {
    pub fn text(&self) -> Option<&str> {
        match self {
            Self::Text(text) => Some(text.trim()).filter(|text| !text.is_empty()),
            _ => None,
        }
    }

    pub fn number(&self) -> Option<f64> {
        match self {
            Self::Number(number) => Some(*number).filter(|number| number.is_finite()),
            _ => None,
        }
    }
}

/// Objects inside objects, and lists inside lists.
const MAX_DEPTH: usize = 16;

/// The fields of a record, or `None` if its format is another one.
pub fn read(data: &[u8]) -> Option<Fields> {
    if data.starts_with(b"TSAF") {
        Tsaf::new(data).read()
    } else if data.starts_with(b"bplist") {
        read_archive(data)
    } else {
        None
    }
}

/// After four letters, the version and the number of entries.
const HEADER: usize = 20;

/// Every value stands before its name, and an object ends with a zero. A text
/// that came up before, value or name, is only a number that counts all texts.
struct Tsaf<'a> {
    data: &'a [u8],
    at: usize,
    texts: Vec<String>,
}

impl<'a> Tsaf<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self {
            data,
            at: HEADER,
            texts: Vec::new(),
        }
    }

    fn read(mut self) -> Option<Fields> {
        if self.byte()? != 0x2b {
            return None;
        }
        let mut fields = Fields::new();
        // A later version may know values that this does not. What comes before them still counts.
        let _ = self.object(&mut fields, 0);
        Some(fields)
    }

    fn byte(&mut self) -> Option<u8> {
        let byte = *self.data.get(self.at)?;
        self.at += 1;
        Some(byte)
    }

    fn take(&mut self, length: usize) -> Option<&'a [u8]> {
        let bytes = self.data.get(self.at..self.at.checked_add(length)?)?;
        self.at += length;
        Some(bytes)
    }

    /// Numbers begin at a multiple of their size.
    fn number<const SIZE: usize>(&mut self) -> Option<[u8; SIZE]> {
        self.at = self.at.next_multiple_of(SIZE);
        self.take(SIZE)?.try_into().ok()
    }

    fn size(&mut self) -> Option<usize> {
        usize::try_from(u32::from_le_bytes(self.number()?)).ok()
    }

    /// After its tag.
    fn text(&mut self, tag: u8) -> Option<String> {
        match tag {
            0x08 => {
                let rest = self.data.get(self.at..)?;
                let bytes = self.take(rest.iter().position(|byte| *byte == 0)?)?;
                self.at += 1;
                let text = String::from_utf8_lossy(bytes).into_owned();
                self.texts.push(text.clone());
                Some(text)
            }
            0x05 => {
                let index = usize::from(self.byte()?);
                self.texts.get(index).cloned()
            }
            _ => None,
        }
    }

    /// After its tag.
    fn object(&mut self, fields: &mut Fields, depth: usize) -> Option<()> {
        let tag = self.byte()?;
        self.text(tag)?;
        loop {
            let tag = self.byte()?;
            if tag == 0 {
                return Some(());
            }
            let value = self.value(tag, depth + 1)?;
            let tag = self.byte()?;
            let name = self.text(tag)?;
            fields.insert(name, value);
        }
    }

    fn value(&mut self, tag: u8, depth: usize) -> Option<Field> {
        if depth > MAX_DEPTH {
            return None;
        }
        Some(match tag {
            0x05 | 0x08 => Field::Text(self.text(tag)?),
            // An address.
            0x21 => {
                let tag = self.byte()?;
                Field::Text(self.text(tag)?)
            }
            // Objects, numbers or texts.
            0x0a | 0x0b | 0x1a | 0x1b => {
                let count = self.size()?;
                let mut list = Vec::new();
                for _ in 0..count {
                    let tag = self.byte()?;
                    list.push(self.value(tag, depth + 1)?);
                }
                Field::List(list)
            }
            0x0d | 0x2d => Field::Number(1.0),
            0x2e => Field::Number(0.0),
            0x0f => Field::Number(self.byte()?.into()),
            0x13 => Field::Number(f32::from_le_bytes(self.number()?).into()),
            // The latter is a date, in seconds.
            0x14 | 0x30 => Field::Number(f64::from_le_bytes(self.number()?)),
            0x15 => {
                let size = self.size()?;
                self.take(size)?;
                Field::Empty
            }
            0x2b => {
                let mut fields = Fields::new();
                self.object(&mut fields, depth)?;
                Field::Object(fields)
            }
            _ => return None,
        })
    }
}

/// An archive is a list of objects that point at each other.
fn read_archive(data: &[u8]) -> Option<Fields> {
    let archive = plist::Value::from_reader(Cursor::new(data)).ok()?;
    let archive = archive.as_dictionary()?;
    let objects = archive.get("$objects")?.as_array()?;
    let root = archive.get("$top")?.as_dictionary()?.get("root")?;
    match unpack(root, objects, 0) {
        Field::Object(fields) => Some(fields),
        _ => None,
    }
}

fn unpack(value: &plist::Value, objects: &[plist::Value], depth: usize) -> Field {
    use plist::Value;
    if depth > MAX_DEPTH {
        return Field::Empty;
    }
    let follow = |uid: &Uid| {
        usize::try_from(uid.get())
            .ok()
            .and_then(|index| objects.get(index))
            .map_or(Field::Empty, |value| unpack(value, objects, depth + 1))
    };
    match value {
        Value::Uid(uid) => follow(uid),
        Value::String(text) if text == "$null" => Field::Empty,
        Value::String(text) => Field::Text(text.clone()),
        Value::Real(number) => Field::Number(*number),
        Value::Integer(number) => number
            .as_signed()
            .map_or(Field::Empty, |number| Field::Number(number as f64)),
        Value::Boolean(flag) => Field::Number(f64::from(u8::from(*flag))),
        Value::Array(list) => Field::List(
            list.iter()
                .map(|item| unpack(item, objects, depth + 1))
                .collect(),
        ),
        Value::Dictionary(object) => unpack_object(object, objects, depth),
        _ => Field::Empty,
    }
}

/// Dates, texts, lists and addresses have classes of their own, with one field that counts.
fn unpack_object(object: &Dictionary, objects: &[plist::Value], depth: usize) -> Field {
    for name in ["NS.time", "NS.string", "NS.objects", "NS.relative"] {
        if let Some(value) = object.get(name) {
            return unpack(value, objects, depth + 1);
        }
    }
    Field::Object(
        object
            .iter()
            .filter(|(name, _)| *name != "$class")
            .map(|(name, value)| (name.clone(), unpack(value, objects, depth + 1)))
            .collect(),
    )
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// Writes TSAF like djay does, with numbers for texts that came up before.
    pub struct Writer {
        data: Vec<u8>,
        texts: Vec<String>,
    }

    impl Writer {
        pub fn new(class: &str) -> Self {
            let mut data = b"TSAF".to_vec();
            data.extend([3, 0, 3, 0]);
            data.resize(HEADER, 0);
            data.push(0x2b);
            let texts = Vec::new();
            Self { data, texts }.put(class)
        }

        fn put(mut self, text: &str) -> Self {
            if let Some(index) = self.texts.iter().position(|known| known == text) {
                self.data.extend([0x05, u8::try_from(index).unwrap()]);
            } else {
                self.data.push(0x08);
                self.data.extend(text.as_bytes());
                self.data.push(0);
                self.texts.push(text.into());
            }
            self
        }

        fn aligned(mut self, tag: u8, bytes: &[u8]) -> Self {
            self.data.push(tag);
            let start = self.data.len().next_multiple_of(bytes.len());
            self.data.resize(start, 0);
            self.data.extend(bytes);
            self
        }

        pub fn text(self, value: &str, name: &str) -> Self {
            self.put(value).put(name)
        }

        pub fn number(self, value: f64, name: &str) -> Self {
            self.aligned(0x14, &value.to_le_bytes()).put(name)
        }

        pub fn date(self, value: f64, name: &str) -> Self {
            self.aligned(0x30, &value.to_le_bytes()).put(name)
        }

        pub fn one(mut self, name: &str) -> Self {
            self.data.push(0x2d);
            self.put(name)
        }

        pub fn object(mut self, name: &str, fill: impl FnOnce(Self) -> Self) -> Self {
            self.data.push(0x2b);
            let mut inner = fill(self.put("ADCMediaItemTitleID"));
            inner.data.push(0);
            inner.put(name)
        }

        pub fn addresses(self, addresses: &[&str], name: &str) -> Self {
            let count = u32::try_from(addresses.len()).unwrap();
            let mut list = self.aligned(0x0b, &count.to_le_bytes());
            for address in addresses {
                list.data.push(0x21);
                list = list.put(address);
            }
            list.put(name)
        }

        pub fn finish(mut self) -> Vec<u8> {
            self.data.push(0);
            self.data
        }
    }

    #[test]
    fn keeps_what_comes_before_something_unknown() {
        let mut data = Writer::new("A").text("one", "first").finish();
        data.pop();
        data.extend([0x7f, 0x08, b'x', 0, 0]);
        let fields = read(&data).unwrap();
        assert_eq!(fields["first"], Field::Text("one".into()));
        assert_eq!(fields.len(), 1);
    }

    #[test]
    fn survives_damage() {
        let whole = Writer::new("A")
            .text("one", "first")
            .number(1.5, "second")
            .object("third", |fields| fields.text("two", "inner"))
            .addresses(&["file:///a"], "fourth")
            .finish();
        for end in 0..whole.len() {
            let _ = read(&whole[..end]);
            for byte in [0x00, 0x05, 0x0b, 0x15, 0x2b, 0xff] {
                let mut damaged = whole.clone();
                damaged[end] = byte;
                let _ = read(&damaged);
            }
        }
        assert_eq!(read(b"something else"), None);
        assert_eq!(read(b"bplist00 but no more"), None);
        // Objects without an end.
        assert!(read(&[&whole[..HEADER], &[0x2b, 0x08, 0].repeat(10_000)].concat()).is_some());
    }

    #[test]
    fn reads_archives_of_apple() {
        use plist::{Dictionary, Uid, Value};
        let uid = |index| Value::Uid(Uid::new(index));
        let object = |fields: Vec<(&str, Value)>| {
            Value::Dictionary(
                fields
                    .into_iter()
                    .map(|(name, value)| (name.to_owned(), value))
                    .collect::<Dictionary>(),
            )
        };
        let archive = object(vec![
            ("$archiver", "NSKeyedArchiver".into()),
            ("$top", object(vec![("root", uid(1))])),
            (
                "$objects",
                Value::Array(vec![
                    "$null".into(),
                    object(vec![
                        ("$class", uid(0)),
                        ("title", uid(2)),
                        ("artist", uid(0)),
                        ("startTime", uid(3)),
                        ("deckNumber", 2.into()),
                        ("loop", uid(1)),
                    ]),
                    "Night Bus".into(),
                    object(vec![("NS.time", 820_497_600.5.into()), ("$class", uid(0))]),
                ]),
            ),
        ]);
        let mut data = Vec::new();
        archive.to_writer_binary(&mut data).unwrap();
        let fields = read(&data).unwrap();
        assert_eq!(fields["title"].text(), Some("Night Bus"));
        assert_eq!(fields["artist"], Field::Empty);
        assert_eq!(fields["startTime"].number(), Some(820_497_600.5));
        assert_eq!(fields["deckNumber"].number(), Some(2.0));
    }
}
