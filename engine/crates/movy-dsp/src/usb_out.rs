//! USB OUT: every track's notes to a computer over USB-C, each track on its own
//! MIDI channel, whatever MIDI FX it carries — or none.
//!
//! What leaves is what the synth is given: the notes AFTER the last MIDI FX, so
//! an arpeggio or a chord is recorded as it sounds. They only exist inside the
//! chain host, so movy's build of it calls `note_tap` on each one
//! (`engine/chain-host-patches/note-tap.patch`). A chain with nothing loaded has no
//! instance to call it; `ChainSlots::on_midi` offers that track's notes itself.
//!
//! One queue per chain with one producer, the ownership `midi_out` documents:
//! a chain takes MIDI, ticks and renders on one thread at a time. `UsbLedger`
//! sends them on the audio thread, after the join.
//!
//! The host puts every packet on cable 2, which is the computer's "Ableton Move
//! (Standalone Port)" AND whatever is plugged into USB-A.

use crate::chain_slots::MOVY_CHAINS;
use core::ffi::c_int;
use std::cell::{Cell, UnsafeCell};
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicUsize, Ordering};

/// Per block. A 16-voice hit is 32 messages, offs included.
const CAP: usize = 64;

thread_local! {
    static DELIVERING: Cell<usize> = const { Cell::new(usize::MAX) };
}

/// Marks `chain` as being handed MIDI on this thread.
pub struct MidiScope;

impl MidiScope {
    pub fn enter(chain: usize) -> Self {
        DELIVERING.with(|c| c.set(chain));
        MidiScope
    }
}

impl Drop for MidiScope {
    fn drop(&mut self) {
        DELIVERING.with(|c| c.set(usize::MAX));
    }
}

/// The chain running on this thread: taking MIDI, ticking or rendering.
fn chain_here() -> usize {
    match DELIVERING.with(|c| c.get()) {
        usize::MAX => match crate::gen_notes::ticking() {
            usize::MAX => crate::midi_out::current_chain(),
            c => c,
        },
        c => c,
    }
}

/// `[status, note, velocity]` for a note message, a zero-velocity on as an off.
fn as_note(msg: &[u8]) -> Option<[u8; 3]> {
    let &[status, note, vel] = msg else { return None };
    if note > 127 {
        return None;
    }
    match status >> 4 {
        9 if vel > 0 => Some([0x90, note, vel.min(127)]),
        8 | 9 => Some([0x80, note, 0]),
        _ => None,
    }
}

pub struct UsbTap {
    q: [UnsafeCell<[[u8; 3]; CAP]>; MOVY_CHAINS],
    n: [AtomicUsize; MOVY_CHAINS],
    /// 0 = off, else the MIDI channel 1-16.
    ch: [AtomicU8; MOVY_CHAINS],
    /// The loaded chain host calls `note_tap`.
    hooked: AtomicBool,
}

// Safe by the per-chain ownership described above.
unsafe impl Sync for UsbTap {}

pub static TAP: UsbTap = UsbTap::new();

impl UsbTap {
    const fn new() -> Self {
        UsbTap {
            q: [const { UnsafeCell::new([[0; 3]; CAP]) }; MOVY_CHAINS],
            n: [const { AtomicUsize::new(0) }; MOVY_CHAINS],
            ch: [const { AtomicU8::new(0) }; MOVY_CHAINS],
            hooked: AtomicBool::new(false),
        }
    }

    pub fn set_hooked(&self, on: bool) {
        self.hooked.store(on, Ordering::Relaxed);
    }

    pub fn hooked(&self) -> bool {
        self.hooked.load(Ordering::Relaxed)
    }

    /// `"<ch>,<ch>,…"`, one per track, 0 = off. All or nothing.
    pub fn set_map(&self, val: &str) -> bool {
        let mut chans = [0u8; MOVY_CHAINS];
        let mut n = 0;
        for f in val.split(',') {
            match f.trim().parse::<u8>() {
                Ok(c) if c <= 16 && n < MOVY_CHAINS => chans[n] = c,
                _ => return false,
            }
            n += 1;
        }
        if n != MOVY_CHAINS {
            return false;
        }
        for (slot, c) in self.ch.iter().zip(chans) {
            slot.store(c, Ordering::Relaxed);
        }
        true
    }

    fn channel(&self, chain: usize) -> u8 {
        self.ch[chain].load(Ordering::Relaxed)
    }

    pub fn any_on(&self) -> bool {
        self.ch.iter().any(|c| c.load(Ordering::Relaxed) != 0)
    }

    /// Queue `msg` if it is a note and the track is on. The caller owns `chain`.
    pub fn offer(&self, chain: usize, msg: &[u8]) {
        if chain >= MOVY_CHAINS || self.channel(chain) == 0 {
            return;
        }
        let Some(m) = as_note(msg) else { return };
        let n = self.n[chain].load(Ordering::Relaxed);
        if n < CAP {
            // Safe: this thread owns `chain`.
            unsafe { (*self.q[chain].get())[n] = m };
            self.n[chain].store(n + 1, Ordering::Relaxed);
        }
    }

    /// A module's OWN USB copy of a note (ChordGen, RithmGen, USB Out) on a
    /// track that already sends them: dropped, or the computer gets it twice.
    /// Only notes — Guitar FX and GM800 drive their dongle with CCs — and only
    /// with the tap in place, the copy that replaces it.
    pub fn swallows(&self, msg: &[u8]) -> bool {
        let &[cin, status, _, _] = msg else { return false };
        if !matches!(cin & 0x0F, 0x08 | 0x09) || status >> 4 != cin & 0x0F || !self.hooked() {
            return false;
        }
        let chain = chain_here();
        chain < MOVY_CHAINS && self.channel(chain) != 0
    }
}

/// Called by the chain host for every note leaving a chain's MIDI FX.
pub unsafe extern "C" fn note_tap(msg: *const u8, len: c_int) {
    if msg.is_null() || len != 3 {
        return;
    }
    TAP.offer(chain_here(), core::slice::from_raw_parts(msg, 3));
}

/// Which notes the computer is holding, so none is left hanging when the thing
/// that would have released it goes away.
pub struct UsbLedger {
    open: [u128; MOVY_CHAINS],
    /// The channel those went out on.
    on_ch: [u8; MOVY_CHAINS],
}

impl UsbLedger {
    pub const fn new() -> Self {
        UsbLedger { open: [0; MOVY_CHAINS], on_ch: [0; MOVY_CHAINS] }
    }

    /// Send this block's notes. `replaced`: chains (bit per slot) whose modules
    /// just changed, whose held notes nobody will release. `muted` tracks start
    /// no notes but still end them. Audio thread, after the join.
    pub fn drain(&mut self, tap: &UsbTap, replaced: u32, muted: impl Fn(usize) -> bool,
                 mut send: impl FnMut([u8; 4])) {
        for chain in 0..MOVY_CHAINS {
            let ch = tap.channel(chain);
            if self.open[chain] != 0 && (ch != self.on_ch[chain] || replaced >> chain & 1 != 0) {
                let was = self.on_ch[chain] - 1;
                while self.open[chain] != 0 {
                    let note = self.open[chain].trailing_zeros() as u8;
                    self.open[chain] &= self.open[chain] - 1;
                    send([0x08, 0x80 | was, note, 0]);
                }
            }
            let n = tap.n[chain].swap(0, Ordering::Relaxed).min(CAP);
            if n == 0 || ch == 0 {
                continue;
            }
            self.on_ch[chain] = ch;
            let silent = muted(chain);
            for i in 0..n {
                // Safe: every producer is joined.
                let [status, note, vel] = unsafe { (*tap.q[chain].get())[i] };
                let bit = 1u128 << note;
                if status == 0x90 {
                    if silent {
                        continue;
                    }
                    self.open[chain] |= bit;
                } else {
                    /* An off for a note the computer never got: a muted one. */
                    if self.open[chain] & bit == 0 {
                        continue;
                    }
                    self.open[chain] &= !bit;
                }
                send([status >> 4, status | (ch - 1), note, vel]);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: &str = "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16";

    fn sent(l: &mut UsbLedger, t: &UsbTap, replaced: u32, muted: bool) -> Vec<[u8; 4]> {
        let mut v = Vec::new();
        l.drain(t, replaced, |_| muted, |m| v.push(m));
        v
    }

    fn on() -> (UsbTap, UsbLedger) {
        let t = UsbTap::new();
        assert!(t.set_map(ALL));
        (t, UsbLedger::new())
    }

    #[test]
    fn a_track_plays_on_its_own_channel() {
        let (t, mut l) = on();
        t.offer(0, &[0x99, 36, 110]);
        t.offer(9, &[0x90, 60, 100]);
        t.offer(9, &[0x90, 60, 0]);
        assert_eq!(sent(&mut l, &t, 0, false),
                   vec![[9, 0x90, 36, 110], [9, 0x99, 60, 100], [8, 0x89, 60, 0]]);
        assert!(sent(&mut l, &t, 0, false).is_empty());
    }

    #[test]
    fn only_notes_and_only_from_tracks_that_are_on() {
        let (t, mut l) = on();
        t.offer(0, &[0xB0, 7, 100]);
        t.offer(0, &[0xF8]);
        t.offer(MOVY_CHAINS, &[0x90, 60, 100]);
        assert!(t.set_map("0,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16"));
        t.offer(0, &[0x90, 60, 100]);
        assert!(sent(&mut l, &t, 0, false).is_empty());
    }

    #[test]
    fn a_malformed_map_changes_nothing() {
        let (t, _) = on();
        for bad in ["", "1", "1,2,3", "17,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16", "x,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16",
                    "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,1"] {
            assert!(!t.set_map(bad), "{bad}");
        }
        assert_eq!((t.channel(0), t.channel(15)), (1, 16));
    }

    #[test]
    fn a_held_note_is_released_when_its_channel_or_module_goes() {
        let (t, mut l) = on();
        t.offer(1, &[0x90, 60, 100]);
        t.offer(2, &[0x90, 64, 100]);
        sent(&mut l, &t, 0, false);
        assert_eq!(sent(&mut l, &t, 1 << 2, false), vec![[8, 0x82, 64, 0]], "only the replaced chain");
        assert!(t.set_map("1,0,3,4,5,6,7,8,9,10,11,12,13,14,15,16"));
        assert_eq!(sent(&mut l, &t, 0, false), vec![[8, 0x81, 60, 0]], "on the channel it started on");
        assert!(sent(&mut l, &t, u32::MAX, false).is_empty());
    }

    #[test]
    fn a_muted_track_ends_notes_but_starts_none() {
        let (t, mut l) = on();
        t.offer(0, &[0x90, 60, 100]);
        sent(&mut l, &t, 0, false);
        t.offer(0, &[0x90, 62, 100]);
        t.offer(0, &[0x80, 60, 0]);
        t.offer(0, &[0x80, 62, 0]);
        assert_eq!(sent(&mut l, &t, 0, true), vec![[8, 0x80, 60, 0]]);
    }

    #[test]
    fn a_modules_own_copy_is_dropped_only_where_the_track_sends_one() {
        let (t, _) = on();
        let note = [0x29, 0x99, 36, 110];
        {
            let _m = MidiScope::enter(3);
            assert!(!t.swallows(&note), "no tap in this chain host: the copy is all there is");
            t.set_hooked(true);
            assert!(t.swallows(&note));
            assert!(t.swallows(&[0x09, 0x99, 36, 110]), "either cable");
            assert!(!t.swallows(&[0x1B, 0xB7, 0x1F, 1]), "a dongle's CC");
        }
        assert!(!t.swallows(&note), "movy's own sends");
        let _tick = crate::gen_notes::TickScope::enter(0);
        assert!(t.swallows(&note), "from a timer");
        assert!(t.set_map("0,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16"));
        assert!(!t.swallows(&note), "track off: the module decides, as before");
    }
}
