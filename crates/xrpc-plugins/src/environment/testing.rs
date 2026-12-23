use std::{
    collections::BTreeSet,
    sync::{Mutex, PoisonError},
    time::Duration,
};

use futures::{FutureExt, future::BoxFuture};

use super::{ActiveWindow, Environment, MediaSession, Reading, SystemInfo};

/// An environment whose readings a test sets.
#[derive(Debug, Default)]
pub struct FakeEnvironment {
    pub media: Mutex<Vec<MediaSession>>,
    pub processes: Mutex<BTreeSet<String>>,
    pub window: Mutex<Option<ActiveWindow>>,
    pub system: Mutex<SystemInfo>,
    pub idle: Mutex<Option<Duration>>,
}

fn read<T: Clone>(slot: &Mutex<T>) -> T {
    slot.lock().unwrap_or_else(PoisonError::into_inner).clone()
}

impl FakeEnvironment {
    pub fn set<T>(slot: &Mutex<T>, value: T) {
        *slot.lock().unwrap_or_else(PoisonError::into_inner) = value;
    }
}

impl Environment for FakeEnvironment {
    fn media(&self) -> Reading<'_, Vec<MediaSession>> {
        async { Ok(read(&self.media)) }.boxed()
    }

    fn processes(&self) -> Reading<'_, BTreeSet<String>> {
        async { Ok(read(&self.processes)) }.boxed()
    }

    fn active_window(&self) -> Reading<'_, Option<ActiveWindow>> {
        async { Ok(read(&self.window)) }.boxed()
    }

    fn system(&self) -> Reading<'_, SystemInfo> {
        async { Ok(read(&self.system)) }.boxed()
    }

    fn idle(&self) -> BoxFuture<'_, Option<Duration>> {
        async { read(&self.idle) }.boxed()
    }
}
