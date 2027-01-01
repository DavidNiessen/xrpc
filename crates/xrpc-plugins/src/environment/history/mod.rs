//! What a DJ program has played, from the library that it keeps on the disk.
//! The library is only read, and only the few records that say what was on a
//! deck within the last hours.

mod record;

use std::{
    path::{Path, PathBuf},
    time::Duration,
};

use chrono::Utc;
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde::Serialize;

use record::{Field, Fields};

/// A program whose play history plugins may ask for. The list is closed, like
/// the one for windows. `packages/schema/src/apps.ts` has the same list in
/// words, checked by testdata/history-apps.json.
#[derive(Debug, PartialEq, Eq)]
pub struct HistoryApp {
    /// What a manifest calls it.
    pub id: &'static str,
    /// As in [`xrpc_core::engine::process_key`].
    programs: &'static [&'static str],
    /// Name of its media session on Windows.
    pub session: &'static str,
    /// Inside the folder for music, by operating system.
    libraries: &'static [&'static str],
}

pub const HISTORY_APPS: &[HistoryApp] = &[HistoryApp {
    id: "djay",
    // The first is the one on Windows, the others are names it has had on macOS.
    programs: &["djayapp", "djay", "djay pro", "djay pro ai"],
    session: "djay",
    libraries: &[
        "djay/djay Media Library/MediaLibrary.db",
        "djay/djay Media Library.djayMediaLibrary/MediaLibrary.db",
    ],
}];

pub fn history_app(id: &str) -> Option<&'static HistoryApp> {
    HISTORY_APPS.iter().find(|app| app.id == id)
}

impl HistoryApp {
    pub fn is_program(&self, name: &str) -> bool {
        self.programs.contains(&name)
    }

    fn library(&self, folders: &[PathBuf]) -> Option<PathBuf> {
        folders
            .iter()
            .flat_map(|folder| self.libraries.iter().map(|library| folder.join(library)))
            .find(|path| path.is_file())
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Play {
    pub id: String,
    pub title: String,
    pub artist: String,
    /// From 1.
    pub deck: Option<u32>,
    /// Unix milliseconds.
    pub started_at: i64,
    pub duration_ms: Option<i64>,
    /// Of the track itself, without the tempo slider.
    pub bpm: Option<f64>,
    /// "Am" or "F#".
    pub key: Option<String>,
    pub isrc: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum HistoryState {
    Ready,
    /// The program is not running.
    #[default]
    Closed,
    /// It is, but there is no library where it should be.
    Missing,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct History {
    pub state: HistoryState,
    /// Whether anything plays right now. `None` if the system does not tell.
    pub playing: Option<bool>,
    /// The latest first.
    pub plays: Vec<Play>,
}

impl History {
    pub fn without_plays(state: HistoryState) -> Self {
        Self {
            state,
            playing: None,
            plays: Vec::new(),
        }
    }
}

/// More than a long night has.
const MAX_PLAYS: u32 = 200;
/// Older ones say more about the user than about what is going on. The latest
/// is an exception: a deck may have kept it overnight.
const MAX_AGE: Duration = Duration::from_secs(12 * 60 * 60);
/// The program writes for a few milliseconds at a time.
const PATIENCE: Duration = Duration::from_millis(500);
/// 2001-01-01, where the clock of Apple begins. In Unix seconds.
const APPLE_EPOCH: f64 = 978_307_200.0;

/// Blocks for a moment.
pub fn read(app: &HistoryApp) -> Result<History, String> {
    // Windows lets people move the folder for music. Programs differ in whether they follow.
    let folders: Vec<_> = [
        dirs::audio_dir(),
        dirs::home_dir().map(|home| home.join("Music")),
    ]
    .into_iter()
    .flatten()
    .collect();
    let Some(library) = app.library(&folders) else {
        return Ok(History::without_plays(HistoryState::Missing));
    };
    read_library(&library, Utc::now().timestamp_millis())
        .map_err(|error| format!("the library of {} could not be read: {error}", app.id))
}

fn read_library(path: &Path, now: i64) -> Result<History, String> {
    // Opened for each look, so that the program finds its files free when it closes.
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let open = || {
        let library = Connection::open_with_flags(path, flags)?;
        library.busy_timeout(PATIENCE)?;
        let rows = library
            .prepare(
                "SELECT key, data FROM database2 WHERE collection = 'historySessionItems'
                 ORDER BY rowid DESC LIMIT ?1",
            )?
            .query_map([MAX_PLAYS], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<Vec<(String, Vec<u8>)>>>()?;
        Ok((library, rows))
    };
    let (library, rows) = open().map_err(|error: rusqlite::Error| error.to_string())?;

    // Otherwise a new version of the format would look like a quiet evening.
    let is_known = |(_, data): &(String, Vec<u8>)| {
        record::read(data).is_some_and(|fields| {
            fields.contains_key("startTime") && fields.contains_key("titleID")
        })
    };
    if !rows.is_empty() && !rows.iter().any(is_known) {
        return Err("it is written in a way that xrpc does not know".into());
    }
    let oldest = now - i64::try_from(MAX_AGE.as_millis()).unwrap_or(i64::MAX);
    let mut plays = Vec::new();
    for (id, data) in rows {
        let Some(fields) = record::read(&data) else {
            continue;
        };
        let oldest = if plays.is_empty() { i64::MIN } else { oldest };
        plays.extend(read_play(&library, id, &fields, oldest));
    }
    plays.sort_by_key(|play| std::cmp::Reverse(play.started_at));
    Ok(History {
        state: HistoryState::Ready,
        playing: None,
        plays,
    })
}

fn text(fields: &Fields, name: &str) -> Option<String> {
    fields.get(name)?.text().map(str::to_owned)
}

fn number(fields: &Fields, name: &str) -> Option<f64> {
    fields.get(name)?.number()
}

fn read_play(library: &Connection, id: String, fields: &Fields, oldest: i64) -> Option<Play> {
    let started_at = ((number(fields, "startTime")? + APPLE_EPOCH) * 1000.0).round() as i64;
    if started_at < oldest {
        return None;
    }
    let Some(Field::Object(track)) = fields.get("titleID") else {
        return None;
    };
    let track_id = text(track, "uuid");
    let of_track = |collection: &str| {
        track_id
            .as_deref()
            .and_then(|track| look_up(library, collection, track))
            .unwrap_or_default()
    };

    let mut title = text(track, "title");
    let mut artist = text(track, "artist");
    if title.is_none() && artist.is_none() {
        let named = of_track("mediaItemTitleIDs");
        title = text(&named, "title");
        artist = text(&named, "artist");
    }
    // What djay shows for a file without a title.
    let title = title.or_else(|| file_name(&of_track("localMediaItemLocations")))?;
    let analysed = of_track("mediaItemAnalyzedData");
    Some(Play {
        id,
        title,
        artist: artist.unwrap_or_default(),
        deck: number(fields, "deckNumber")
            .filter(|deck| (1.0..=4.0).contains(deck))
            .map(|deck| deck as u32),
        started_at,
        duration_ms: number(track, "duration")
            .filter(|seconds| *seconds > 0.0)
            .map(|seconds| (seconds * 1000.0).round() as i64),
        bpm: track_id
            .as_deref()
            .and_then(|track| corrected_bpm(library, track))
            .or_else(|| number(&analysed, "bpm"))
            .filter(|bpm| *bpm > 0.0)
            // djay keeps 127.98 as 127.98000335693.
            .map(|bpm| (bpm * 100.0).round() / 100.0),
        key: number(&analysed, "keySignatureIndex").and_then(key_name),
        isrc: text(track, "isrc"),
    })
}

/// C major, A minor, C# major, A# minor and so on.
fn key_name(index: f64) -> Option<String> {
    const NOTES: [&str; 12] = [
        "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
    ];
    if !(0.0..24.0).contains(&index) {
        return None;
    }
    let index = index as usize;
    let (major, is_minor) = (index / 2, index % 2 == 1);
    Some(if is_minor {
        format!("{}m", NOTES[(major + 9) % 12])
    } else {
        NOTES[major].to_owned()
    })
}

/// What the user made of the tempo, mostly because the analysis took half or double of it.
fn corrected_bpm(library: &Connection, track: &str) -> Option<f64> {
    library
        .query_row(
            "SELECT manualBPM FROM secondaryIndex_mediaItemUserDataIndex WHERE rowid =
             (SELECT rowid FROM database2 WHERE collection = 'mediaItemUserData' AND key = ?1)",
            [track],
            |row| row.get::<_, Option<f64>>(0),
        )
        .ok()
        .flatten()
        .filter(|bpm| *bpm > 0.0)
}

/// One record that belongs to a track. Without it, a play is still a play.
fn look_up(library: &Connection, collection: &str, track: &str) -> Option<Fields> {
    let data = library
        .prepare("SELECT data FROM database2 WHERE collection = ?1 AND key = ?2")
        .and_then(|mut statement| {
            statement
                .query_row(params![collection, track], |row| row.get::<_, Vec<u8>>(0))
                .optional()
        })
        .ok()??;
    record::read(&data)
}

/// Only the name. Where the file is concerns nobody.
fn file_name(location: &Fields) -> Option<String> {
    let Some(Field::List(addresses)) = location.get("sourceURIs") else {
        return None;
    };
    addresses.iter().filter_map(Field::text).find_map(|text| {
        let path = url::Url::parse(text)
            .ok()
            .filter(|url| url.scheme() == "file")?
            .path()
            .to_owned();
        // On Windows, djay escapes the separators of a path as well.
        let path = percent_encoding::percent_decode_str(&path).decode_utf8_lossy();
        let name = path.rsplit(['/', '\\']).next()?;
        let name = name.rsplit_once('.').map_or(name, |(name, _)| name).trim();
        (!name.is_empty()).then(|| name.to_owned())
    })
}

#[cfg(test)]
mod tests {
    use super::{record::tests::Writer, *};

    #[test]
    fn matches_the_list_for_authors() {
        let shared: Vec<String> = serde_json::from_str(include_str!(
            "../../../../../packages/schema/testdata/history-apps.json"
        ))
        .unwrap();
        let own: Vec<_> = HISTORY_APPS.iter().map(|app| app.id).collect();
        assert_eq!(own, shared);
    }

    /// 2027-01-01 12:00 UTC.
    const NOW: i64 = 1_798_804_800_000;
    const MINUTE: i64 = 60_000;

    fn seconds(time: i64) -> f64 {
        time as f64 / 1000.0 - APPLE_EPOCH
    }

    struct Library {
        folder: tempfile::TempDir,
        connection: Connection,
    }

    impl Library {
        /// As YapDatabase lays it out.
        fn new() -> Self {
            let folder = tempfile::tempdir().unwrap();
            let path = folder.path().join("djay/djay Media Library");
            std::fs::create_dir_all(&path).unwrap();
            let connection = Connection::open(path.join("MediaLibrary.db")).unwrap();
            connection
                .execute_batch(
                    "PRAGMA journal_mode = WAL;
                     CREATE TABLE database2 (
                         rowid INTEGER PRIMARY KEY, collection CHAR NOT NULL, key CHAR NOT NULL,
                         data BLOB, metadata BLOB
                     );
                     CREATE TABLE secondaryIndex_mediaItemUserDataIndex (
                         rowid INTEGER PRIMARY KEY, tags TEXT, manualBPM REAL
                     );
                     CREATE UNIQUE INDEX true_primary_key ON database2 (collection, key);",
                )
                .unwrap();
            Self { folder, connection }
        }

        fn add(&self, collection: &str, key: &str, data: &[u8]) {
            self.connection
                .execute(
                    "INSERT INTO database2 (collection, key, data) VALUES (?1, ?2, ?3)",
                    params![collection, key, data],
                )
                .unwrap();
        }

        fn read(&self) -> Result<History, String> {
            self.read_at(NOW)
        }

        fn read_at(&self, now: i64) -> Result<History, String> {
            let app = history_app("djay").unwrap();
            read_library(&app.library(&[self.folder.path().into()]).unwrap(), now)
        }
    }

    #[test]
    fn reads_while_the_program_writes() {
        let library = Library::new();
        assert_eq!(library.read().unwrap().plays, []);

        let older = Writer::new("ADCHistorySessionItem")
            .text("play-1", "uuid")
            .object("titleID", |track| {
                track
                    .text("track-1", "uuid")
                    .text("Night Bus", "title")
                    .text("Mara Lind", "artist")
                    .number(215.5, "duration")
                    .text("DEZZ92600001", "isrc")
            })
            .number(2.0, "deckNumber")
            .date(seconds(NOW - 10 * MINUTE), "startTime")
            .finish();
        let latest = Writer::new("ADCHistorySessionItem")
            .text("play-2", "uuid")
            .object("titleID", |track| {
                track
                    .text("Kalter Kaffee", "title")
                    .text("Kalter Kaffee", "artist")
            })
            .one("deckNumber")
            .date(seconds(NOW - MINUTE), "startTime")
            .finish();
        let yesterday = Writer::new("ADCHistorySessionItem")
            .object("titleID", |track| track.text("Old", "title"))
            .date(seconds(NOW - 24 * 60 * MINUTE), "startTime")
            .finish();
        let analysed = Writer::new("ADCMediaItemAnalyzedData")
            .number(85.0, "bpm")
            .finish();
        library.add("mediaItemAnalyzedData", "track-1", &analysed);
        library.add("mediaItemUserData", "track-1", b"");
        library
            .connection
            .execute(
                "INSERT INTO secondaryIndex_mediaItemUserDataIndex (rowid, manualBPM)
                 VALUES (last_insert_rowid(), 170)",
                [],
            )
            .unwrap();
        library.add("historySessionItems", "play-0", &yesterday);
        library.add("historySessionItems", "play-1", &older);
        library.add("historySessionItems", "play-2", &latest);

        let History { state, plays, .. } = library.read().unwrap();
        assert_eq!(state, HistoryState::Ready);
        assert_eq!(
            plays,
            [
                Play {
                    id: "play-2".into(),
                    title: "Kalter Kaffee".into(),
                    artist: "Kalter Kaffee".into(),
                    deck: Some(1),
                    started_at: NOW - MINUTE,
                    ..Play::default()
                },
                Play {
                    id: "play-1".into(),
                    title: "Night Bus".into(),
                    artist: "Mara Lind".into(),
                    deck: Some(2),
                    started_at: NOW - 10 * MINUTE,
                    duration_ms: Some(215_500),
                    bpm: Some(170.0),
                    key: None,
                    isrc: Some("DEZZ92600001".into()),
                },
            ]
        );
    }

    /// Rows of djay 6.0 on Windows, with invented texts of the same length.
    #[test]
    fn reads_what_djay_writes() {
        let library = Library::new();
        let rows: Vec<(String, String, String)> =
            serde_json::from_str(include_str!("testdata/djay-6.json")).unwrap();
        for (collection, key, hex) in &rows {
            let data: Vec<u8> = hex
                .as_bytes()
                .chunks(2)
                .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
                .collect();
            library.add(collection, key, &data);
        }
        let plays = library.read_at(1_798_740_700_000).unwrap().plays;
        let numbers: Vec<_> = plays
            .iter()
            .map(|play| {
                let key = play.key.as_deref().unwrap_or_default();
                (play.started_at, play.deck, play.duration_ms, play.bpm, key)
            })
            .collect();
        assert_eq!(
            numbers,
            [
                (1_798_740_642_163, Some(1), Some(197_618), Some(85.0), "Am"),
                (
                    1_798_738_895_602,
                    Some(2),
                    Some(244_320),
                    Some(151.73),
                    "D#m"
                ),
                (
                    1_798_727_642_193,
                    Some(2),
                    Some(257_000),
                    Some(127.98),
                    "Bm"
                ),
            ]
        );
        assert!(plays[0].title.starts_with("Invented text 3 lorem"));
        assert_eq!(plays[0].artist, "Invente");
        assert_eq!(plays[0].isrc.as_deref(), Some("Invented tex"));
        assert!(plays[2].artist.starts_with("Invented text 94"));
        assert_eq!(plays[2].isrc, None);
    }

    #[test]
    fn finds_a_name_for_files_without_one() {
        let library = Library::new();
        let play = |track: &str| {
            Writer::new("ADCHistorySessionItem")
                .date(seconds(NOW), "startTime")
                .object("titleID", |fields| fields.text(track, "uuid"))
                .finish()
        };
        for track in ["named", "file", "unknown"] {
            library.add("historySessionItems", track, &play(track));
        }
        let named = Writer::new("ADCMediaItemTitleID")
            .text("Night Bus", "title")
            .finish();
        library.add("mediaItemTitleIDs", "named", &named);
        let location = Writer::new("ADCMediaItemLocation")
            .addresses(
                &["file:///D:%5CMusic%5CSets%5CMara%20Lind%20-%20F%C3%B6hn.mp3"],
                "sourceURIs",
            )
            .finish();
        library.add("localMediaItemLocations", "file", &location);

        let plays = library.read().unwrap().plays;
        let mut titles: Vec<_> = plays.iter().map(|play| play.title.as_str()).collect();
        titles.sort_unstable();
        assert_eq!(titles, ["Mara Lind - Föhn", "Night Bus"]);
    }

    #[test]
    fn keeps_the_latest_however_old() {
        let library = Library::new();
        for (key, hours) in [("one", 40), ("two", 30)] {
            let play = Writer::new("ADCHistorySessionItem")
                .object("titleID", |track| track.text(key, "title"))
                .date(seconds(NOW - hours * 60 * MINUTE), "startTime")
                .finish();
            library.add("historySessionItems", key, &play);
        }
        let plays = library.read().unwrap().plays;
        assert_eq!(plays.len(), 1);
        assert_eq!(plays[0].title, "two");
    }

    #[test]
    fn names_the_keys() {
        let names = [
            (0.0, "C"),
            (1.0, "Am"),
            (4.0, "D"),
            (17.0, "Fm"),
            (20.0, "A#"),
            (23.0, "G#m"),
        ];
        for (index, name) in names {
            assert_eq!(key_name(index).as_deref(), Some(name));
        }
        assert_eq!(key_name(24.0), None);
        assert_eq!(key_name(-1.0), None);
    }

    #[test]
    fn says_when_it_cannot_read_a_library() {
        let library = Library::new();
        library.add("historySessionItems", "play-1", b"something else");
        let changed = Writer::new("ADCHistorySessionItem")
            .text("play-2", "uuid")
            .finish();
        library.add("historySessionItems", "play-2", &changed);
        assert!(library.read().unwrap_err().contains("does not know"));
        library
            .connection
            .execute("DROP TABLE database2", [])
            .unwrap();
        assert!(library.read().is_err());
    }
}
