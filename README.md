# Cue Stack

A show control sequencer for a small themed scene. Cues fade lights and fire effects on a 512-channel DMX universe, and two safety interlocks always win over the show.

**Why it exists:** themed attractions run on show control: timed cues that drive lights, fog, water and sound together. Walt Disney Imagineering's R&D Creative Technologist internship asks for "custom software + hardware solutions" and prototypes that demonstrate interaction, and Universal Creative's Realtime Media internship asks for connecting software to show hardware "through APIs such as DMX". This is a small, honest version of that job.

## What it does

- **Timecode:** cues run on `HH:MM:SS:FF` timecode at 24, 25, 30 or 60 fps.
- **Fades:** each cue fades its fixture from wherever it really was (even mid-fade) to new values.
- **Validation:** the show file is checked before it loads: overlapping DMX addresses, channels past 512, values outside 0-255, cues after the end, two cues on one fixture in the same frame.
- **Guest zone interlock:** when the zone isn't clear, fog and water stay at 0 while the lights keep running.
- **E-STOP:** effects off, every light to a steady work light. Clearing it never restarts the show by itself; an operator presses Play.
- **Art-Net player** (`artnet/artnet.py`): sends the exported show to real lights through any Art-Net to DMX node over the network.

## Run it

Open `index.html` in a browser. It works offline, straight from disk.

To send a show to real lights:

```
python3 artnet/artnet.py show-frames.json --dry-run
python3 artnet/artnet.py show-frames.json --host 192.168.1.50
```

## Hardware (optional, yours to test)

- An Art-Net to DMX node (a small box with a network port and a DMX output).
- One or two cheap DMX RGB lights. Set the light's DMX address to match the show file.
- Fog and water stay virtual. Don't wire real effects without someone who's trained to.

## How it's built

- `show.js`: the engine. Pure functions with no page code, so the same file runs in the browser and in the tests.
- `app.js`: the page: stage preview, transport, cue list, DMX view.
- `artnet/artnet.py`: builds ArtDmx packets byte by byte (header, OpDmx 0x5000 little-endian, protocol 14, sequence 1-255, 15-bit Port-Address, big-endian length) and plays frames on a clock so a slow frame doesn't make the show drift. It ends with a blackout packet.

## Tests

```bash
npm install            # once, installs jsdom for the page tests
npm test
python3 -m pip install pytest
(cd artnet && python3 -m pytest)
```

- `tests/show.test.js` (17): timecode round trips, every validation rule, fades, interrupted fades, both interlocks at every frame, and 40 random shows whose export must replay to exactly the same universe.
- `tests/ui.test.js` (8): loads the real page in jsdom and drives it: scrub, interlock, E-STOP, playback to the end, bad files, export.
- `artnet/tests/test_artnet.py` (23): packet layout against the spec, Port-Address split, padding, sequence wrap, timing with a fake clock, real UDP packets to a local listener, and a full show exported by the JavaScript engine and played by the Python player.

## What I'd build next

A cue editor on the page (today you edit the JSON), sound cues synced to the timecode, and a second universe.
