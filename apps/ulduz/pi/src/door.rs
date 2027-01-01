//! The password for adding, changing and deleting films. Nobody can choose it here: that works only in Pi Remote, see desk.rs.
use crate::turns;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::{fs::File, io::Read, path::PathBuf, sync::RwLock, time::Duration};

/// About a second of work for the first Pi, and so much for each guess of somebody who got hold of the file.
const ROUNDS: u32 = 100_000;

/// The password itself is kept nowhere. All of this is hexadecimal.
#[derive(Clone, Serialize, Deserialize)]
pub struct Lock { salt: String, rounds: u32, hash: String, /** What a browser shows after the login. A new password brings a new one. */ ticket: String }

pub enum Answer { Come(String), Wrong, /** Somebody else is trying at this moment. */ Busy }

fn hex(b: &[u8]) -> String { b.iter().map(|b| format!("{b:02x}")).collect() }
fn random() -> Result<String> { let mut b = [0; 32]; File::open("/dev/urandom")?.read_exact(&mut b)?; Ok(hex(&b)) }
fn work(password: &str, salt: &str, rounds: u32) -> String {
    let mut out = [0; 32];
    pbkdf2::pbkdf2_hmac::<Sha256>(password.as_bytes(), salt.as_bytes(), rounds, &mut out);
    hex(&out)
}
/// Takes the same time wherever the first difference is.
fn same(a: &str, b: &str) -> bool { a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |n, (x, y)| n | (x ^ y)) == 0 }

impl Lock {
    pub fn new(password: &str) -> Result<Lock> {
        let salt = random()?;
        Ok(Lock { hash: work(password, &salt, ROUNDS), rounds: ROUNDS, salt, ticket: random()? })
    }
}

pub struct Door { /** None: nobody has chosen a password yet, so nobody gets in. */ lock: RwLock<Option<Lock>>, /** DATA. */ data: PathBuf }

impl Door {
    pub fn new(lock: Option<Lock>, data: PathBuf) -> Door { Door { lock: RwLock::new(lock), data } }
    fn lock(&self) -> Option<Lock> { self.lock.read().unwrap_or_else(|e| e.into_inner()).clone() }
    pub fn change(&self, lock: Option<Lock>) { *self.lock.write().unwrap_or_else(|e| e.into_inner()) = lock }
    pub fn exists(&self) -> bool { self.lock().is_some() }

    pub fn knows(&self, cookies: Option<&str>) -> bool {
        let Some(lock) = self.lock() else { return false };
        cookies.into_iter().flat_map(|c| c.split(';')).filter_map(|c| c.trim().strip_prefix("ulduz=")).any(|t| same(t, &lock.ticket))
    }

    /// One try at a time in all instances, and a wrong one costs a second more, so guessing gets nowhere.
    pub fn knock(&self, password: &str) -> Answer {
        let Ok(Some(_one)) = turns::try_take(&self.data, "guess") else { return Answer::Busy };
        let Some(lock) = self.lock() else { return Answer::Wrong };
        if same(&work(password, &lock.salt, lock.rounds), &lock.hash) { return Answer::Come(lock.ticket) }
        std::thread::sleep(Duration::from_secs(1));
        Answer::Wrong
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_right_password_opens() {
        let data = std::env::temp_dir().join(format!("ulduz-door-{}", std::process::id()));
        let door = Door::new(None, data.clone());
        assert!(!door.exists() && !door.knows(Some("ulduz=")) && matches!(door.knock(""), Answer::Wrong));
        door.change(Some(Lock::new("correct horse").unwrap()));
        let Answer::Come(ticket) = door.knock("correct horse") else { panic!("the right password") };
        let cookie = format!("other=1; ulduz={ticket}");
        assert!(matches!(door.knock("correct hors"), Answer::Wrong));
        assert!(door.knows(Some(&cookie)) && !door.knows(Some("ulduz=")) && !door.knows(None));
        // it comes back from the file as it was
        let kept = serde_json::to_string(&door.lock()).unwrap();
        assert!(!kept.contains("horse"));
        assert!(Door::new(serde_json::from_str(&kept).unwrap(), data.clone()).knows(Some(&cookie)));
        door.change(Some(Lock::new("correct horse").unwrap()));
        assert!(!door.knows(Some(&cookie)), "a new password ends all logins, also if it is the same one");
        let one = turns::take(&data, "guess").unwrap();
        assert!(matches!(door.knock("correct horse"), Answer::Busy), "another instance is at it");
        drop(one);
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn the_work_is_the_one_of_the_standard() {
        // the second one of the known tests for PBKDF2 with HMAC-SHA-256
        assert_eq!(work("password", "salt", 2), "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43");
    }
}
