"""Play a Cue Stack export on real DMX lights over Art-Net.

Art-Net carries DMX-512 inside UDP packets (port 6454). Most cheap
"Art-Net to DMX" nodes and many LED controllers understand it.

    python3 artnet.py show-frames.json --dry-run          # print, send nothing
    python3 artnet.py show-frames.json --host 192.168.1.50

Only standard library modules are used.
"""
from __future__ import annotations

import argparse
import json
import socket
import struct
import sys
import time
from typing import Callable, Iterator

ARTNET_PORT = 6454
HEADER = b"Art-Net\x00"
OP_DMX = 0x5000          # OpDmx, sent little-endian
PROTOCOL_VERSION = 14     # sent big-endian
UNIVERSE_SIZE = 512


def build_artdmx(data: bytes | bytearray | list[int], universe: int = 0, sequence: int = 0, physical: int = 0) -> bytes:
    """Build one ArtDmx packet.

    universe is the 15-bit Port-Address (Net 7 bits, Sub-Net 4 bits, Universe 4 bits).
    sequence 0 turns sequencing off; 1 to 255 lets the receiver drop late packets.
    DMX data must be 2 to 512 bytes and an even length, so an odd length gets one 0 added.
    """
    payload = bytes(data)
    if not 1 <= len(payload) <= UNIVERSE_SIZE:
        raise ValueError("DMX data must be 1 to 512 bytes")
    if any(b > 255 for b in payload):
        raise ValueError("DMX values must be 0 to 255")
    if len(payload) % 2:
        payload += b"\x00"
    if not 0 <= universe <= 0x7FFF:
        raise ValueError("universe must be 0 to 32767")
    if not 0 <= sequence <= 255 or not 0 <= physical <= 255:
        raise ValueError("sequence and physical must be 0 to 255")
    sub_uni = universe & 0xFF
    net = (universe >> 8) & 0x7F
    return (
        HEADER
        + struct.pack("<H", OP_DMX)
        + struct.pack(">H", PROTOCOL_VERSION)
        + bytes([sequence, physical, sub_uni, net])
        + struct.pack(">H", len(payload))
        + payload
    )


def parse_artdmx(packet: bytes) -> dict:
    """Read an ArtDmx packet back (used by the tests and handy for debugging)."""
    if packet[:8] != HEADER:
        raise ValueError("not an Art-Net packet")
    (opcode,) = struct.unpack("<H", packet[8:10])
    if opcode != OP_DMX:
        raise ValueError(f"not ArtDmx (opcode 0x{opcode:04x})")
    (version,) = struct.unpack(">H", packet[10:12])
    sequence, physical, sub_uni, net = packet[12:16]
    (length,) = struct.unpack(">H", packet[16:18])
    data = packet[18:18 + length]
    if len(data) != length:
        raise ValueError("packet is shorter than its length field")
    return {"version": version, "sequence": sequence, "physical": physical,
            "universe": (net << 8) | sub_uni, "data": data}


def load_export(path: str) -> dict:
    with open(path, encoding="utf-8") as f:
        show = json.load(f)
    for key in ("fps", "frames", "changes"):
        if key not in show:
            raise ValueError(f"{path} is missing '{key}'. Export it from Cue Stack with 'Export frames'.")
    if show["fps"] not in (24, 25, 30, 60):
        raise ValueError("fps must be 24, 25, 30 or 60")
    return show


def universes(show: dict) -> Iterator[tuple[int, bytes]]:
    """Yield (frame, 512 bytes) for every frame, applying the sparse changes in order."""
    universe = bytearray(UNIVERSE_SIZE)
    changes = sorted(show["changes"], key=lambda c: c["frame"])
    k = 0
    for frame in range(show["frames"]):
        while k < len(changes) and changes[k]["frame"] == frame:
            for ch, value in changes[k]["changes"].items():
                ch = int(ch)
                if not 1 <= ch <= UNIVERSE_SIZE or not 0 <= int(value) <= 255:
                    raise ValueError(f"frame {frame}: channel {ch} = {value} is out of range")
                universe[ch - 1] = int(value)
            k += 1
        yield frame, bytes(universe)


def play(show: dict, send: Callable[[bytes], None], sleep: Callable[[float], None] = time.sleep,
         clock: Callable[[], float] = time.monotonic, universe: int | None = None) -> int:
    """Send every frame at the show's frame rate. Returns how many packets went out.

    Timing follows the clock, not a fixed sleep, so a slow frame doesn't make the whole show drift.
    After the last frame it sends one blackout packet so nothing is left on.
    """
    uni = show.get("universe", 0) if universe is None else universe
    period = 1.0 / show["fps"]
    start = clock()
    sent = 0
    seq = 0
    for frame, data in universes(show):
        due = start + frame * period
        wait = due - clock()
        if wait > 0:
            sleep(wait)
        seq = seq % 255 + 1  # 1..255, never 0
        send(build_artdmx(data, universe=uni, sequence=seq))
        sent += 1
    seq = seq % 255 + 1
    send(build_artdmx(bytes(UNIVERSE_SIZE), universe=uni, sequence=seq))
    return sent + 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Play a Cue Stack export over Art-Net.")
    ap.add_argument("export", help="show-frames.json from Cue Stack")
    ap.add_argument("--host", help="IP address of the Art-Net node")
    ap.add_argument("--port", type=int, default=ARTNET_PORT)
    ap.add_argument("--universe", type=int, help="override the universe in the file")
    ap.add_argument("--dry-run", action="store_true", help="print a summary and send nothing")
    args = ap.parse_args(argv)
    try:
        show = load_export(args.export)
    except (OSError, ValueError, json.JSONDecodeError) as e:
        print(f"Can't read the show: {e}", file=sys.stderr)
        return 2
    seconds = show["frames"] / show["fps"]
    if args.dry_run or not args.host:
        lit = max(sum(1 for b in data if b) for _, data in universes(show))
        print(f"{show.get('name', 'show')}: {show['frames']} frames at {show['fps']} fps ({seconds:.1f} s), "
              f"up to {lit} channels lit at once. Dry run: nothing sent.")
        if not args.host and not args.dry_run:
            print("Add --host <node IP> to send it to real lights.")
        return 0
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        n = play(show, lambda pkt: sock.sendto(pkt, (args.host, args.port)), universe=args.universe)
    except KeyboardInterrupt:
        sock.sendto(build_artdmx(bytes(UNIVERSE_SIZE)), (args.host, args.port))
        print("Stopped. Sent a blackout.")
        return 130
    finally:
        sock.close()
    print(f"Sent {n} packets to {args.host}:{args.port}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
