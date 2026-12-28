//! What the window isn't on, told as it comes (ADR 0154): one light connection to each server signed in to, held by the
//! app itself with that server's own session (`GET /api/notices`: the cookies the main window keeps for it, asked as
//! the phone app asks), and none while everything is on the page. The server writes a notification there the moment it
//! has it, for every account signed in, in the words of its push. What the open page tells by itself is left to it, and
//! no page hears of another server's.
//!
//! The line goes on from what it heard: back after a cut, a restart or a night, the server says what came meanwhile. A
//! server from before this refuses it and keeps the counts (workspaces.rs), as does one whose line doesn't hold.

use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{BufRead, BufReader, Read};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

use serde_json::{json, Value};
use tauri::webview::Cookie;
use tauri::{AppHandle, Manager, Url};

use crate::{cookies, main_window, workspaces};

const PATH: &str = "/api/notices";
const CONNECT: Duration = Duration::from_secs(10);
/// The server says something every 25 s: silent this long, the line is dead (a computer that slept, another network).
const SILENCE: Duration = Duration::from_secs(40);
/// A line still open that said nothing for this long, by the wall clock, which goes on while a computer sleeps.
const SLEPT: Duration = Duration::from_secs(60);
/// Between tries: the first, the longest while the server can't be reached, and after it refused.
const FIRST: Duration = Duration::from_secs(2);
const LONGEST: Duration = Duration::from_secs(15);
const REFUSED: Duration = Duration::from_secs(5 * 60);
/// A line down for less than this is on its way back, and says itself what came meanwhile.
const BACK_WITHIN: Duration = Duration::from_secs(60);
/// One line of an answer: past it, it isn't ours.
const TEXT_MAX: u64 = 1024 * 1024;
/// Notifications remembered as told, against one said twice as the line comes back.
const TOLD_MAX: usize = 300;
/// A call rings this long (the server's `RING_MS`), its icon called again this often.
const RINGS_FOR: Duration = Duration::from_secs(45);
const RING_EVERY: Duration = Duration::from_secs(3);

#[derive(Default)]
pub struct Listening(Mutex<HashMap<String, Line>>);

/// One server's line.
#[derive(Default)]
struct Line {
    /// The thread that holds it: another took its place when this changed.
    run: u64,
    /// The sign-ins it was opened with: other ones open it anew.
    session: String,
    cookie: String,
    live: bool,
    /// It was live, until then.
    ended: Option<Instant>,
    /// When it last said something.
    spoke: Option<SystemTime>,
    /// Up to when everything was told, by the server's clock.
    heard: Option<String>,
    told: VecDeque<String>,
    /// The account the window is on there.
    current: Option<String>,
    /// Calls ringing there now.
    rings: HashSet<String>,
}

/// What a line's event has to tell.
#[derive(Debug, PartialEq)]
enum News {
    Notice(Value),
    /// More came while the line was down than is told one by one.
    Missed(Value),
}

fn lines(app: &AppHandle) -> std::sync::MutexGuard<'_, HashMap<String, Line>> {
    app.state::<Listening>().inner().0.lock().unwrap_or_else(|e| e.into_inner())
}

/// The line `run` holds; None once it was closed or replaced.
fn mine<T>(app: &AppHandle, server: &str, run: u64, with: impl FnOnce(&mut Line) -> T) -> Option<T> {
    lines(app).get_mut(server).filter(|line| line.run == run).map(with)
}

/// How a server's news is told now.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Told {
    /// By its line, as it comes.
    Live,
    /// By its line, which is on its way back.
    Soon,
    /// By how much its counts grew.
    Counts,
}

fn told_by(live: bool, ended: Option<Duration>) -> Told {
    match (live, ended) {
        (true, _) => Told::Live,
        (false, Some(since)) if since < BACK_WITHIN => Told::Soon,
        _ => Told::Counts,
    }
}

pub fn told(app: &AppHandle, server: &str) -> Told {
    lines(app).get(server).map_or(Told::Counts, |line| told_by(line.live, line.ended.map(|at| at.elapsed())))
}

/// The counts told what came to `server` until `at` (its clock): its line, once back, goes on from there.
pub fn counted(app: &AppHandle, server: &str, at: Option<String>) {
    if let (Some(line), Some(at)) = (lines(app).get_mut(server), at.filter(|at| moment(at))) {
        if !line.live {
            line.heard = Some(at);
        }
    }
}

/// A moment as the server writes it (`2026-12-26T10:00:00.000Z`): one after another, as text too.
fn moment(at: &str) -> bool {
    at.len() == 24 && at.ends_with('Z') && at.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'-' | b':' | b'.' | b'T' | b'Z'))
}

/// The sign-ins among a server's cookies, its accounts' each (ADR 0183): the others change by themselves.
fn sign_ins(cookies: &[(&str, &str)]) -> Vec<String> {
    let mut found: Vec<String> = cookies
        .iter()
        .filter(|(name, value)| name.contains("session_token") && !value.is_empty())
        .map(|(name, value)| format!("{name}={value}"))
        .collect();
    found.sort();
    found
}

/// The servers that need a line, with their sign-ins and cookies. None while one account is all there is and the window
/// is on its server (`open`): its page hears everything.
fn wanted(servers: Vec<(String, Vec<(&str, &str)>)>, open: Option<&str>) -> Vec<(String, String, String)> {
    let mut accounts = 0;
    let found: Vec<_> = servers
        .into_iter()
        .filter_map(|(server, cookies)| {
            let session = sign_ins(&cookies);
            if session.is_empty() {
                return None;
            }
            accounts += session.iter().filter(|s| s.contains("_multi-")).count().max(1);
            Some((server, session.join("; "), workspaces::cookie_header(cookies.into_iter())))
        })
        .collect();
    if accounts > 1 || found.iter().any(|(server, ..)| Some(server.as_str()) != open) {
        found
    } else {
        Vec::new()
    }
}

fn cookies_of<'a>(server: &str, window: &'a [Cookie<'static>]) -> Vec<(&'a str, &'a str)> {
    let Ok(url) = server.parse::<Url>() else { return Vec::new() };
    window.iter().filter(|c| workspaces::sent_to(*c, &url)).map(|c| (c.name(), c.value())).collect()
}

/// Opens, keeps and closes the lines, as the app's list and the window's cookies say now (None: the web view didn't
/// answer).
pub fn follow(app: &AppHandle, servers: &[String], window: Option<&[Cookie<'static>]>, open: Option<&str>) {
    let opened = settle(&mut lines(app), servers, window, open);
    for (server, run) in opened {
        let app = app.clone();
        std::thread::spawn(move || keep(&app, &server, run));
    }
}

/// The lines as they are to be; the ones to open, with their runs.
fn settle(
    lines: &mut HashMap<String, Line>,
    servers: &[String],
    window: Option<&[Cookie<'static>]>,
    open: Option<&str>,
) -> Vec<(String, u64)> {
    static RUNS: AtomicU64 = AtomicU64::new(1);
    lines.retain(|server, _| servers.contains(server));
    let Some(window) = window else { return Vec::new() };
    let wanted = wanted(servers.iter().map(|s| (s.clone(), cookies_of(s, window))).collect(), open);
    lines.retain(|server, _| wanted.iter().any(|(s, ..)| s == server));
    let mut opened = Vec::new();
    for (server, session, cookie) in wanted {
        let line = lines.entry(server.clone()).or_default();
        line.cookie = cookie;
        if line.session == session {
            continue;
        }
        line.session = session;
        line.run = RUNS.fetch_add(1, Ordering::Relaxed);
        down(line);
        opened.push((server, line.run));
    }
    opened
}

/// Removed from the app, or signed out of: nothing of it is told any more, nor what still waited its turn.
pub fn close(app: &AppHandle, server: &str) {
    lines(app).remove(server);
    main_window::forget_notices(app, server);
}

fn down(line: &mut Line) {
    if std::mem::take(&mut line.live) {
        line.ended = Some(Instant::now());
    }
    line.spoke = None;
    line.rings.clear();
}

/// How a line ended.
#[derive(Clone, Copy, Debug, PartialEq)]
enum End {
    /// It was live.
    Cut,
    Unreachable,
    /// The server takes no such line (an older one), or not this one now.
    Refused,
}

/// How long until the next try, before chance spreads it: after a release every app comes back at once.
fn wait_after(end: End, last: Duration) -> Duration {
    match end {
        End::Cut => FIRST,
        End::Unreachable => (last * 2).clamp(FIRST, LONGEST),
        End::Refused => REFUSED,
    }
}

/// Holds one server's line until it is closed or replaced.
fn keep(app: &AppHandle, server: &str, run: u64) {
    let mut wait = Duration::ZERO;
    loop {
        let Some((cookie, heard)) = mine(app, server, run, |line| (line.cookie.clone(), line.heard.clone())) else {
            return;
        };
        let end = match open(server, &cookie, heard.as_deref(), SILENCE) {
            Ok(answer) => {
                each(answer, |event| hear(app, server, run, event));
                let was_live = mine(app, server, run, |line| {
                    let live = line.live;
                    down(line);
                    live
                });
                if was_live == Some(true) {
                    End::Cut
                } else {
                    End::Unreachable
                }
            }
            Err(end) => end,
        };
        wait = wait_after(end, wait);
        std::thread::sleep(wait.mul_f64(0.5 + workspaces::random()));
    }
}

/// The answer that never ends, silent for `silence` at most.
fn open(server: &str, cookie: &str, heard: Option<&str>, silence: Duration) -> Result<impl BufRead, End> {
    let agent = ureq::AgentBuilder::new().timeout_connect(CONNECT).timeout_read(silence).redirects(0).build();
    let mut request = agent
        .get(&format!("{server}{PATH}"))
        .set("Cookie", cookie)
        .set("X-Agentes-Client", "mobile")
        .set("Accept", "text/event-stream");
    if let Some(heard) = heard {
        request = request.set("Last-Event-ID", heard);
    }
    match request.call() {
        Ok(answer) if answer.content_type() == "text/event-stream" => Ok(BufReader::new(answer.into_reader())),
        Ok(_) | Err(ureq::Error::Status(400..=499, _)) => Err(End::Refused),
        Err(_) => Err(End::Unreachable),
    }
}

#[derive(Debug, Default, PartialEq)]
struct Event {
    id: String,
    name: String,
    data: String,
}

/// Each event as it comes, until one isn't wanted (`on` says false) or the answer ends.
fn each(mut answer: impl BufRead, mut on: impl FnMut(Event) -> bool) {
    let mut event = Event::default();
    let mut text = String::new();
    loop {
        text.clear();
        let read = answer.by_ref().take(TEXT_MAX).read_line(&mut text);
        if !read.is_ok_and(|n| n > 0) || !text.ends_with('\n') {
            return;
        }
        let line = text.trim_end_matches(['\r', '\n']);
        if line.is_empty() {
            if !on(std::mem::take(&mut event)) {
                return;
            }
            continue;
        }
        match line.split_once(": ") {
            Some(("id", value)) => event.id = value.into(),
            Some(("event", value)) => event.name = value.into(),
            Some(("data", value)) => event.data = value.into(),
            _ => {}
        }
    }
}

impl Line {
    /// The window is no longer signed in there as this line is. Unknown (the web view didn't answer) is no.
    fn signed_otherwise(&self, server: &str, window: Option<&[Cookie<'static>]>) -> bool {
        window.is_some_and(|window| self.session != sign_ins(&cookies_of(server, window)).join("; "))
    }

    /// The computer slept through what comes now: all of it would be told at once, one by one. Opened anew, the line says
    /// how many there are.
    fn slept(&mut self, now: SystemTime) -> bool {
        let last = self.spoke.replace(now);
        last.and_then(|at| now.duration_since(at).ok()).is_some_and(|quiet| quiet > SLEPT)
    }

    /// Takes an event in: what it has to tell, each notification once.
    fn take(&mut self, event: &Event, data: &Value) -> Vec<News> {
        self.live = true;
        self.ended = None;
        if moment(&event.id) && self.heard.as_deref().is_none_or(|heard| heard < event.id.as_str()) {
            self.heard = Some(event.id.clone());
        }
        let list = |key: &str| data[key].as_array().cloned().unwrap_or_default();
        let (notices, missed) = match event.name.as_str() {
            "ready" => {
                let window = list("people").into_iter().find(|p| p["current"] == true);
                self.current = window.and_then(|p| p["id"].as_str().map(str::to_string));
                (list("notices"), list("missed"))
            }
            "notice" => (vec![data.clone()], Vec::new()),
            _ => return Vec::new(),
        };
        let mut news: Vec<News> = Vec::new();
        for notice in notices {
            let name = format!("{} {}", notice["id"], notice["at"]);
            if self.told.contains(&name) {
                continue;
            }
            self.told.push_back(name);
            if self.told.len() > TOLD_MAX {
                self.told.pop_front();
            }
            news.push(News::Notice(notice));
        }
        news.extend(missed.into_iter().map(News::Missed));
        news
    }
}

/// False once the line is no longer to be heard.
fn hear(app: &AppHandle, server: &str, run: u64, event: Event) -> bool {
    if mine(app, server, run, |line| line.slept(SystemTime::now())) != Some(false) {
        return false;
    }
    let data: Value = serde_json::from_str(&event.data).unwrap_or_default();
    // Signed out there, or on another account, since the line was opened: it opens anew as the window is now, and what
    // it says next is told then.
    let quiet = matches!(event.name.as_str(), "beat" | "ring_over");
    if !quiet && moved(app, server, run) {
        workspaces::on_focus(app);
        return false;
    }
    if event.name == "ring_over" {
        let ring = data["id"].as_str().unwrap_or_default();
        return mine(app, server, run, |line| line.rings.remove(ring)).is_some();
    }
    let Some(news) = mine(app, server, run, |line| line.take(&event, &data)) else { return false };
    for one in news {
        match one {
            News::Notice(notice) => tell(app, server, run, &notice),
            News::Missed(missed) => tell_missed(app, server, run, &missed),
        }
    }
    true
}

fn moved(app: &AppHandle, server: &str, run: u64) -> bool {
    let Some(page) = app.get_webview(main_window::LABEL) else { return false };
    let window = cookies::read(&page);
    mine(app, server, run, |line| line.signed_otherwise(server, window.as_deref())) != Some(false)
}

/// The open page tells what comes to its own server and account.
fn of_the_page(app: &AppHandle, server: &str, run: u64, user: &str) -> bool {
    let open = app.get_webview(main_window::LABEL).and_then(|page| page.url().ok());
    open.is_some_and(|url| url.origin().ascii_serialization() == server) && on(app, server, run, user)
}

/// The window is on this account at that server.
fn on(app: &AppHandle, server: &str, run: u64, user: &str) -> bool {
    mine(app, server, run, |line| line.current.as_deref() == Some(user)) == Some(true)
}

/// Someone meant the person, though nothing waits: told before the rest, as the page does (useNoticesElsewhere.ts).
const FOR_THEM: [&str; 3] = ["dm", "mention", "call_missed"];

fn yields(notice: &Value) -> bool {
    notice["waiting"] != true && !notice["kind"].as_str().is_some_and(|kind| FOR_THEM.contains(&kind))
}

/// A server's words, as a notification takes them.
fn words(text: &Value, max: usize) -> String {
    let text = text.as_str().unwrap_or_default();
    text.chars().map(|c| if c.is_control() { ' ' } else { c }).take(max).collect::<String>().trim().to_string()
}

/// The page a click opens, on its server and account: the inbox at that notification, which goes on to its place.
fn page_of(server: &str, news: &Value) -> Option<Url> {
    let id = |key: &str| news[key].as_str().filter(|id| workspaces::good_id(id));
    let mut url: Url = format!("{server}/org/{}/notifications", id("orgId")?).parse().ok()?;
    if let Some(open) = id("id") {
        url.query_pairs_mut().append_pair("open", open);
    }
    url.query_pairs_mut().append_pair("as", id("user")?);
    Some(url)
}

fn tell(app: &AppHandle, server: &str, run: u64, notice: &Value) {
    let user = notice["user"].as_str().unwrap_or_default();
    let org = notice["orgId"].as_str().unwrap_or_default();
    workspaces::heard(app, server, user, org);
    let title = words(&notice["title"], main_window::NOTIFY_TITLE_MAX);
    let Some(url) = page_of(server, notice).filter(|_| !title.is_empty()) else { return };
    if of_the_page(app, server, run, user) {
        return;
    }
    let rings = notice["kind"] == "call_incoming";
    // Stop acts with the window's session there: only for the account it is on.
    let phone = notice["phoneId"].as_str().filter(|id| workspaces::good_id(id) && on(app, server, run, user));
    main_window::notice_elsewhere(
        app,
        main_window::Telling {
            title,
            body: words(&notice["body"], main_window::NOTIFY_BODY_MAX),
            url,
            stop: phone.map(|phone| json!({ "server": server, "orgId": org, "phoneId": phone })),
            ring: rings,
            // The page that would ring isn't here: the system's sound does, once.
            sound: rings,
            yields: yields(notice),
            in_front: true,
        },
    );
    if let (true, Some(id)) = (rings, notice["id"].as_str()) {
        ring(app, server, run, id);
    }
}

fn tell_missed(app: &AppHandle, server: &str, run: u64, missed: &Value) {
    let user = missed["user"].as_str().unwrap_or_default();
    let count = missed["count"].as_u64().unwrap_or(0);
    let labels = crate::menus::labels(app);
    let here = crate::local_server::is_here(app, server);
    let name = words(&missed["orgName"], main_window::NOTIFY_TITLE_MAX);
    let text = workspaces::notice_text(&labels, server, here, &name, count);
    let (Some((title, body)), Some(url)) = (text, page_of(server, missed)) else { return };
    if count == 0 || of_the_page(app, server, run, user) {
        return;
    }
    let quiet = main_window::Telling { yields: true, in_front: true, ..main_window::Telling::new(title, body, url) };
    main_window::notice_elsewhere(app, quiet);
}

/// The app's icon calls for as long as the call rings there: over, or the line gone, it stops.
fn ring(app: &AppHandle, server: &str, run: u64, id: &str) {
    if mine(app, server, run, |line| line.rings.insert(id.to_string())) != Some(true) {
        return;
    }
    let (app, server, id) = (app.clone(), server.to_string(), id.to_string());
    std::thread::spawn(move || {
        let since = Instant::now();
        while since.elapsed() < RINGS_FOR && mine(&app, &server, run, |line| line.rings.contains(&id)) == Some(true) {
            main_window::call_out(&app, true);
            std::thread::sleep(RING_EVERY);
        }
        mine(&app, &server, run, |line| line.rings.remove(&id));
        main_window::call_out(&app, false);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    const AT: &str = "2026-12-26T10:00:00.000Z";
    const LATER: &str = "2026-12-26T10:00:05.000Z";

    fn event(name: &str, id: &str, data: Value) -> Event {
        Event { id: id.into(), name: name.into(), data: data.to_string() }
    }
    fn take(line: &mut Line, name: &str, id: &str, data: Value) -> Vec<News> {
        line.take(&event(name, id, data.clone()), &data)
    }
    fn dm(id: &str) -> Value {
        json!({ "user": "u1", "orgId": "o1", "id": id, "at": AT, "kind": "dm", "waiting": false, "title": "Ana · Northwind" })
    }

    #[test]
    fn a_line_only_for_what_the_page_does_not_hear() {
        let at = |server: &str, cookies: &[(&'static str, &'static str)]| (server.to_string(), cookies.to_vec());
        let cloud = at("https://app.agentes.chat", &[("better-auth.session_token", "a.1"), ("theme", "dark")]);
        let own = at("https://agentes.example.com", &[("better-auth.session_token", "b.1"), ("better-auth.session_token_multi-b", "b.1")]);
        let open = Some("https://app.agentes.chat");
        assert!(wanted(vec![cloud.clone()], open).is_empty(), "one server and account: its page hears them");
        let signed_out = at("https://x.example.com", &[("theme", "dark")]);
        assert!(wanted(vec![cloud.clone(), signed_out.clone()], open).is_empty());
        // The window is on that other server's sign-in: no page hears the first one's.
        assert_eq!(wanted(vec![cloud.clone(), signed_out], Some("https://x.example.com")).len(), 1);
        let both = wanted(vec![cloud, own], open);
        assert_eq!(both.len(), 2, "the window may be on either at any time");
        assert_eq!(both[0].1, "better-auth.session_token=a.1");
        assert_eq!(both[0].2, "better-auth.session_token=a.1; theme=dark");
        // Two accounts on one server.
        let two = at("https://app.agentes.chat", &[
            ("better-auth.session_token", "a.1"),
            ("better-auth.session_token_multi-a", "a.1"),
            ("better-auth.session_token_multi-c", "c.1"),
        ]);
        assert_eq!(wanted(vec![two], open).len(), 1);
    }

    #[test]
    fn another_account_or_a_sign_out_opens_it_anew_and_nothing_else_does() {
        let now = sign_ins(&[("s.session_token", "a"), ("s.session_token_multi-a", "a"), ("s.session_data", "1")]);
        assert_eq!(now, sign_ins(&[("s.session_data", "2"), ("s.session_token_multi-a", "a"), ("s.session_token", "a")]));
        assert_ne!(now, sign_ins(&[("s.session_token", "b"), ("s.session_token_multi-a", "a")]));
        assert!(sign_ins(&[("s.session_token", ""), ("s.session_data", "1")]).is_empty());
    }

    fn cookie(server: &str, name: &'static str, value: &'static str) -> Cookie<'static> {
        let host = server.parse::<Url>().unwrap().host_str().unwrap().to_string();
        Cookie::build((name, value)).domain(host).path("/").secure(true).build()
    }

    #[test]
    fn a_server_removed_or_signed_out_of_is_heard_no_more() {
        let (first, own) = ("https://app.agentes.chat", "https://agentes.example.com");
        let servers = [first.to_string(), own.to_string()];
        let both = [cookie(first, "s.session_token", "a"), cookie(own, "s.session_token", "b")];
        let mut lines = HashMap::new();
        assert_eq!(settle(&mut lines, &servers, Some(&both), Some(first)).len(), 2);
        assert!(settle(&mut lines, &servers, Some(&both), Some(first)).is_empty(), "they go on");
        // The web view didn't answer: nothing is known, and only the list speaks.
        assert!(!lines[own].signed_otherwise(own, None));
        assert!(settle(&mut lines, &servers, None, Some(first)).is_empty());
        assert_eq!(lines.len(), 2);
        settle(&mut lines, &servers[..1], None, Some(first));
        assert!(lines.contains_key(first) && !lines.contains_key(own), "removed");
        // It answered with no cookie: the last sign-in is gone.
        assert!(lines[first].signed_otherwise(first, Some(&[])));
        settle(&mut lines, &servers[..1], Some(&[]), None);
        assert!(lines.is_empty());
    }

    #[test]
    fn each_notification_is_told_once_however_often_it_is_said() {
        let mut line = Line::default();
        let ready = json!({ "people": [{ "id": "u2", "current": false }, { "id": "u1", "current": true }], "notices": [dm("n1")], "missed": [] });
        assert_eq!(take(&mut line, "ready", AT, ready.clone()), vec![News::Notice(dm("n1"))]);
        assert!(line.live);
        assert_eq!(line.current.as_deref(), Some("u1"));
        assert!(take(&mut line, "notice", AT, dm("n1")).is_empty());
        assert_eq!(take(&mut line, "notice", LATER, dm("n2")).len(), 1);
        // Back after a cut, the server says what it can't know was heard.
        down(&mut line);
        assert!(take(&mut line, "ready", LATER, ready).is_empty());
        // Said again later (a reminder), it is news.
        let mut again = dm("n1");
        again["at"] = json!(LATER);
        assert_eq!(take(&mut line, "notice", LATER, again).len(), 1);
        let missed = json!({ "people": [], "notices": [], "missed": [{ "user": "u1", "orgId": "o1", "orgName": "Northwind", "count": 5 }] });
        assert!(matches!(take(&mut line, "ready", LATER, missed)[..], [News::Missed(_)]));
    }

    #[test]
    fn it_goes_on_from_what_it_heard_and_never_back() {
        let mut line = Line::default();
        take(&mut line, "beat", LATER, json!({}));
        take(&mut line, "notice", AT, dm("n1"));
        assert_eq!(line.heard.as_deref(), Some(LATER));
        take(&mut line, "beat", "tomorrow", json!({}));
        assert_eq!(line.heard.as_deref(), Some(LATER), "no moment");
    }

    #[test]
    fn a_computer_that_slept_asks_how_many_instead_of_hearing_each() {
        let mut line = Line::default();
        let start = SystemTime::now();
        let at = |secs| start + Duration::from_secs(secs);
        assert!(!line.slept(at(0)));
        assert!(!line.slept(at(25)));
        assert!(line.slept(at(625)));
        // Opened anew, and a clock set back is no sleep.
        down(&mut line);
        assert!(!line.slept(at(627)));
        assert!(!line.slept(at(100)));
    }

    #[test]
    fn the_counts_tell_only_what_no_line_will() {
        assert_eq!(told_by(true, None), Told::Live);
        assert_eq!(told_by(false, Some(Duration::from_secs(5))), Told::Soon, "a restart: it says itself what came");
        assert_eq!(told_by(false, Some(Duration::from_secs(90))), Told::Counts);
        assert_eq!(told_by(false, None), Told::Counts, "a server from before the line");
    }

    #[test]
    fn tries_come_apart_and_an_older_server_is_left_alone() {
        assert_eq!(wait_after(End::Cut, LONGEST), FIRST);
        assert_eq!(wait_after(End::Unreachable, Duration::ZERO), FIRST);
        assert_eq!(wait_after(End::Unreachable, Duration::from_secs(4)), Duration::from_secs(8));
        assert_eq!(wait_after(End::Unreachable, LONGEST), LONGEST, "back within half a minute of the network");
        assert_eq!(wait_after(End::Refused, FIRST), REFUSED);
    }

    #[test]
    fn a_click_opens_it_on_its_server_and_account() {
        let page = |news: Value| page_of("https://agentes.example.com", &news).map(|u| u.to_string());
        assert_eq!(page(dm("n1")).as_deref(), Some("https://agentes.example.com/org/o1/notifications?open=n1&as=u1"));
        assert_eq!(
            page(json!({ "user": "u1", "orgId": "o1", "count": 5 })).as_deref(),
            Some("https://agentes.example.com/org/o1/notifications?as=u1")
        );
        assert_eq!(page(json!({ "user": "u1", "orgId": "../x", "id": "n1" })), None);
    }

    #[test]
    fn news_lets_what_is_for_the_person_go_first() {
        for (kind, waiting, after) in [("agent_reply", false, true), ("approval", true, false), ("dm", false, false), ("call_missed", false, false)] {
            assert_eq!(yields(&json!({ "kind": kind, "waiting": waiting })), after, "{kind}");
        }
        assert_eq!(words(&json!("a\u{7}\nb"), 80), "a  b");
        assert_eq!(words(&json!("é".repeat(90)), 80).chars().count(), 80);
    }

    #[test]
    fn events_as_they_come() {
        let text = format!("id: {AT}\nevent: ready\ndata: {{\"a\": \"b: c\"}}\n\n: hello\nevent: beat\r\ndata: {{}}\r\n\r\nevent: cut\nda");
        let mut heard = Vec::new();
        each(text.as_bytes(), |e| {
            heard.push(e);
            true
        });
        assert_eq!(heard.len(), 2);
        assert_eq!(heard[0], Event { id: AT.into(), name: "ready".into(), data: "{\"a\": \"b: c\"}".into() });
        assert_eq!((heard[1].name.as_str(), heard[1].id.as_str()), ("beat", ""));
        let mut count = 0;
        each("event: a\n\nevent: b\n\n".as_bytes(), |_| {
            count += 1;
            false
        });
        assert_eq!(count, 1);
    }

    /// Answers one request with `answer`, then keeps the connection open and silent for `silent`; what was asked.
    fn server(answer: &'static str, silent: Duration) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let asked = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut head = String::new();
            let mut from = BufReader::new(stream.try_clone().unwrap());
            while !head.ends_with("\r\n\r\n") {
                from.read_line(&mut head).unwrap();
            }
            stream.write_all(answer.as_bytes()).unwrap();
            std::thread::sleep(silent);
            head.to_ascii_lowercase()
        });
        (address, asked)
    }

    #[test]
    fn asks_as_the_phone_app_and_hears_each_event_at_once_until_silence() {
        let answer = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n15\r\nevent: beat\ndata: {}\n\r\n1\r\n\n\r\n";
        let (address, asked) = server(answer, Duration::from_millis(900));
        let from = Instant::now();
        let line = open(&address, "s.session_token=a", Some(AT), Duration::from_millis(400)).unwrap();
        let mut heard = Vec::new();
        each(line, |e| {
            heard.push((e.name, from.elapsed()));
            true
        });
        assert_eq!(heard.len(), 1);
        assert!(heard[0].1 < Duration::from_millis(350), "as it comes, not when the answer ends: {:?}", heard[0].1);
        assert!(from.elapsed() < Duration::from_millis(850), "silence ends it");
        let asked = asked.join().unwrap();
        for header in ["get /api/notices ", "cookie: s.session_token=a", "x-agentes-client: mobile", "last-event-id: 2026-12-26t10:00:00.000z"] {
            assert!(asked.contains(header), "{header} in {asked}");
        }
        assert!(!asked.contains("origin:"));
    }

    #[test]
    fn a_server_without_the_line_refuses_and_one_that_is_off_is_tried_again() {
        let ends = |answer: &'static str| {
            let (address, asked) = server(answer, Duration::ZERO);
            let end = open(&address, "c=1", None, Duration::from_secs(2)).err();
            assert!(!asked.join().unwrap().contains("last-event-id"));
            end
        };
        assert_eq!(ends("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n"), Some(End::Refused));
        assert_eq!(ends("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 0\r\n\r\n"), Some(End::Refused));
        assert_eq!(ends("HTTP/1.1 302 Found\r\nLocation: https://other.example.com/\r\nContent-Length: 0\r\n\r\n"), Some(End::Refused));
        assert_eq!(ends("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n"), Some(End::Unreachable));
        let closed = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        assert_eq!(open(&format!("http://{closed}"), "c=1", None, SILENCE).err(), Some(End::Unreachable));
    }
}
