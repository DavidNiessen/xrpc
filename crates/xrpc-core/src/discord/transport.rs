//! Finds Discord's socket and speaks its framing: little-endian opcode and
//! length, then JSON.

use std::{io, path::PathBuf};

use serde_json::Value;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

const MAX_FRAME: u32 = 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Opcode {
    Handshake = 0,
    Frame = 1,
    Close = 2,
    Ping = 3,
    Pong = 4,
}

impl TryFrom<u32> for Opcode {
    type Error = io::Error;

    fn try_from(code: u32) -> io::Result<Self> {
        Ok(match code {
            0 => Self::Handshake,
            1 => Self::Frame,
            2 => Self::Close,
            3 => Self::Ping,
            4 => Self::Pong,
            _ => return Err(io::Error::new(io::ErrorKind::InvalidData, "unknown opcode")),
        })
    }
}

pub trait Stream: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> Stream for T {}

pub async fn write_frame(
    stream: &mut (impl AsyncWrite + Unpin + ?Sized),
    opcode: Opcode,
    body: &Value,
) -> io::Result<()> {
    let body = body.to_string();
    let mut frame = Vec::with_capacity(8 + body.len());
    frame.extend((opcode as u32).to_le_bytes());
    frame.extend((body.len() as u32).to_le_bytes());
    frame.extend(body.as_bytes());
    stream.write_all(&frame).await?;
    stream.flush().await
}

pub async fn read_frame(
    stream: &mut (impl AsyncRead + Unpin + ?Sized),
) -> io::Result<(Opcode, Value)> {
    let opcode = Opcode::try_from(stream.read_u32_le().await?)?;
    let length = stream.read_u32_le().await?;
    if length > MAX_FRAME {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "frame too large",
        ));
    }
    let mut body = vec![0; length as usize];
    stream.read_exact(&mut body).await?;
    Ok((opcode, serde_json::from_slice(&body).unwrap_or(Value::Null)))
}

/// Places where a Discord client may listen, in order of preference.
#[derive(Debug, Clone)]
pub struct Endpoints(pub Vec<PathBuf>);

impl Default for Endpoints {
    fn default() -> Self {
        let names = (0..10).map(|index| format!("discord-ipc-{index}"));
        #[cfg(windows)]
        {
            Self(
                names
                    .map(|name| PathBuf::from(format!(r"\\.\pipe\{name}")))
                    .collect(),
            )
        }
        #[cfg(not(windows))]
        {
            let names: Vec<_> = names.collect();
            let folders = Self::folders();
            Self(
                folders
                    .iter()
                    .flat_map(|folder| names.iter().map(move |name| folder.join(name)))
                    .collect(),
            )
        }
    }
}

impl Endpoints {
    /// Sandboxed builds of Discord put their socket into a folder of their own.
    #[cfg(not(windows))]
    fn folders() -> Vec<PathBuf> {
        const NESTED: [&str; 7] = [
            "",
            "app/com.discordapp.Discord",
            "app/com.discordapp.DiscordCanary",
            "app/dev.vencord.Vesktop",
            ".flatpak/com.discordapp.Discord/xdg-run",
            ".flatpak/dev.vencord.Vesktop/xdg-run",
            "snap.discord",
        ];
        let mut folders = Vec::new();
        for key in ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"] {
            if let Some(root) = std::env::var_os(key).map(PathBuf::from) {
                folders.extend(NESTED.iter().map(|nested| root.join(nested)));
            }
        }
        folders.push("/tmp".into());
        folders
    }

    pub async fn connect(&self) -> io::Result<Box<dyn Stream>> {
        let mut last = io::Error::from(io::ErrorKind::NotFound);
        for path in &self.0 {
            match open(path).await {
                Ok(stream) => return Ok(stream),
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => last = error,
            }
        }
        Err(last)
    }
}

#[cfg(windows)]
async fn open(path: &std::path::Path) -> io::Result<Box<dyn Stream>> {
    let pipe = tokio::net::windows::named_pipe::ClientOptions::new().open(path)?;
    Ok(Box::new(pipe))
}

#[cfg(not(windows))]
async fn open(path: &std::path::Path) -> io::Result<Box<dyn Stream>> {
    Ok(Box::new(tokio::net::UnixStream::connect(path).await?))
}
