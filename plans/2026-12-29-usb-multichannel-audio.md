# Multichannel USB audio: one output per track

Asked for by the user on 2026-12-29: plug an external multichannel sound card (inputs and outputs) into the Move
running Movy, and give every track its own output.

**Status:** Phase 0 is written and self-tested, NOT run. Nothing on the Move or in the engine has changed.

## In one paragraph
The engine side is easy: every track is already separate just before it is summed. The hard part is the socket. The
Move is wired to be plugged INTO a computer, so a card on USB-C finds nobody to drive it. Ableton's own tool names a
hidden mode that looks like it turns the socket round. Phase 0 finds out in two minutes, without a card. If it does
not work, plan B takes the separate tracks through a computer.

## What is known

**Read on this Move or in the code**
- `ChainSlots::render` (`chain_slots.rs`) holds each track's finished stereo block in `scratch[i]`, after its FX and
  before the fader, until `mix_into(&mut out…, scratch, &self.mixes[i])`. The 3 send returns are separate until
  `sends.finish`. Master FX and the limiter only touch the sum.
- movy-host is one process and the only owner of the hardware, so a second audio destination has nobody to fight.
- The internal link (SPI) carries 2 channels in and 2 out. More can only leave by USB or by network.
- USB-C goes to an internal hub (USB2533) with the CM4 (Linux) on port 1 and the XMOS on port 2. The computer is the
  host of both. USB-A belongs to the XMOS and is MIDI only. Ableton: audio interfaces are not supported on either.
- That hub can swap its upstream side with port 1 (FlexConnect), and port 1 is where the CM4 is.
- The XMOS has three control modes: 0 control surface, 1 standalone (Movy, Move), 2 `cmIsUsbHost`. MoveXmosCli names
  the third but only offers the first two. Set: `F0 00 21 1D 01 01 46 <mode> F7`; ask: `… 47 F7`; the XMOS answers
  `… 47 <mode> F7`, and the tool gives it 1 s.
- Linux: dwc2 can be host or device; its ID pin says device. Device-tree overlays apply live, so the role can be
  forced and undone without touching the boot. usbfs is there. No ALSA and no `snd-usb-audio`, so the card needs a
  driver of our own. dwc2 has no descriptor DMA: one interrupt per packet, up to 8000/s in each direction.

**Inferred, Phase 0 proves it or not**
- Mode 2 makes the XMOS turn the hub round. From its name and from the CM4 being on port 1; nobody has published it.
- Movy keeps its audio, pads and screen in mode 2. The modes exclude each other, so this is a real doubt.
- The XMOS may keep the mode across a restart (Move asks for it at every boot). So the Move is never left in mode 2.

**Not known yet**
- Whether USB-C can power anything in that mode. Schwung's notes say no. Assume an adapter that feeds 5 V.
- Whether USB-A MIDI (the Twister) survives mode 2.
- Whether the timing holds with 16 tracks playing.

## What the user gives up while a card is plugged in
USB-C stops being a link to the computer: no USB OUT notes, no "Ableton Move Audio" input in Live, no cable network.
Wi-Fi (web pages, MCP, deploys) stays.

## Phases
Each one can stop the project, cheapest first.

### Phase 0: does the socket turn round? No card, about 2 min
`scripts/usb-host-probe.sh run`. It restarts Movy twice, puts the USB controller in host mode, sends mode 2 for 25 s,
watches which USB devices appear, and puts everything back. A separate watchdog does so if the run hangs, and Ableton's
own tool confirms the final mode.
- Before: nothing in USB-C (not even the charger), battery above half, Twister in USB-A, a Set that can be played.
- During the 25 s: play pads, turn a Twister knob, listen, look at the screen.
- **GO:** Linux sees `0424:2533` (hub) and `2982:1958` (XMOS), and Movy keeps 344 frames/s.
- **HALF:** the hub turns round but Movy loses the hardware. The audio would have to reach the XMOS over USB: a much
  bigger project, to be discussed before going on.
- **NO-GO:** no hub. Plan B.
- Risk: the Move stays in mode 2 and Movy does not start. Way back over Wi-Fi: `usb-host-probe.sh restore`; last
  resort, power off and on.

### Phase 1: does the card play in time? Needs the card and a powered adapter
A stand-alone test program: open the card, a different tone on each output, Movy playing 16 tracks, 30 minutes.
- **GO:** no dropouts on the card and no new `late_frames` in Movy.
- To tune: USB interrupt thread above the render helpers (FIFO 68), and which of cores 0-2 it lives on.
- If our driver cannot hold it: build `snd-usb-audio` for this exact kernel, loaded from `/data`.

### Phase 2: tracks to outputs
1. Engine: a direct-out bank next to `mix_into`. Per track: off, or an output pair, or a single output; after fader,
   pan and mute; and whether it stays in the main mix. Off costs one test per track. A sleeping track writes silence.
2. Host: after `engine_render`, copy the bank (8 KB for 16 stereo tracks) into a lock-free ring. Never wait in the
   audio thread: a full ring drops and counts.
3. A `movy-usbaudio` thread on cores 0-2: ring → clock matching → card. The card and the Move have separate clocks, so
   a small resampler follows the ring's fill level. Aim: under 10 ms more than the jack.
4. Every way out of Movy sends mode 1, and so does its start when no card is in use.

### Phase 3: controls
- Settings: `USB CARD` off / on, with the card's name and its number of outputs, or why it is not working.
- Track menu and web PRESET page: `CARD OUT` (`USB OUT` is already the MIDI one): MAIN, 1-2, 3-4, … or 1, 2, 3, …
- First plug-in: track N to pair N while there are pairs; the rest stay in the main mix.
- The jack keeps the whole mix unless a track is taken out of it. Sends and master FX stay on the main mix; the three
  send returns can have their own outputs.

### Phase 4: inputs
First, choose which card input feeds Movy's line input: every sampler, looper and Line In module gets it with no other
change. A different input per track comes later; it needs a change in the chain host.

## Sizes
| | Channels | Per USB packet (limit 1024 bytes) |
|---|---|---|
| 16 mono tracks | 16 | 288 bytes (24 bit) |
| 16 stereo tracks | 32 | 576 bytes (24 bit), 768 (32 bit) |

A card with fewer outputs shares them: 8 outputs are 4 stereo tracks or 8 mono ones. The card must be class compliant
(work on an iPad with no driver) and USB 2.0 high speed.

## Plan B: through a computer
The same direct-out bank, sent over the network with Ableton's open Link Audio library, already used by Schwung's
`link_subscriber.cpp`: 16 stereo channels, about 23 Mbit/s, over the USB-C cable. Live shows each one as an input and
the card stays on the computer. It needs Live 12.4 (this Mac has 12.1.5) and a computer on stage. If Live must not be
a condition, the Move can present itself as a 32-channel sound card instead (FunctionFS, already in its kernel).

## Questions for the user
1. Which card? Its model decides the number of outputs and whether it needs a driver.
2. Tracks in stereo or in mono?
3. What are the inputs for: sampling and looping, or playing through a track's effects?
4. Is a computer acceptable if the direct way is impossible?
