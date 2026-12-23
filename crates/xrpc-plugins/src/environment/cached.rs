use std::time::Duration;

use tokio::{sync::Mutex, time::Instant};

/// Shares one reading between plugins that ask at about the same time.
#[derive(Debug)]
pub struct Cached<T> {
    lifetime: Duration,
    slot: Mutex<Option<(Instant, Result<T, String>)>>,
}

impl<T: Clone> Cached<T> {
    pub fn new(lifetime: Duration) -> Self {
        Self {
            lifetime,
            slot: Mutex::new(None),
        }
    }

    pub async fn get(&self, read: impl AsyncFnOnce() -> Result<T, String>) -> Result<T, String> {
        let mut slot = self.slot.lock().await;
        if let Some((at, value)) = &*slot
            && at.elapsed() < self.lifetime
        {
            return value.clone();
        }
        let value = read().await;
        *slot = Some((Instant::now(), value.clone()));
        value
    }
}
