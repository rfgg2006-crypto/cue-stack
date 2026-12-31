import json
import socket
import struct
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import artnet  # noqa: E402

HERE = Path(__file__).resolve().parents[1]


def test_header_layout_matches_the_spec():
    pkt = artnet.build_artdmx(bytes([10, 20, 30, 40]), universe=0, sequence=7, physical=2)
    assert pkt[:8] == b"Art-Net\x00"
    assert pkt[8:10] == b"\x00\x50"          # OpDmx 0x5000, low byte first
    assert pkt[10:12] == b"\x00\x0e"         # protocol 14, high byte first
    assert pkt[12] == 7 and pkt[13] == 2
    assert pkt[16:18] == b"\x00\x04"         # length, high byte first
    assert pkt[18:] == bytes([10, 20, 30, 40])
    assert len(pkt) == 18 + 4


def test_full_universe_is_530_bytes():
    pkt = artnet.build_artdmx(bytes(512))
    assert len(pkt) == 530
    assert pkt[16:18] == struct.pack(">H", 512)


def test_odd_length_gets_padded():
    pkt = artnet.build_artdmx(bytes([1, 2, 3]))
    assert struct.unpack(">H", pkt[16:18])[0] == 4
    assert pkt[18:] == bytes([1, 2, 3, 0])


@pytest.mark.parametrize("uni,sub,net", [(0, 0, 0), (1, 1, 0), (15, 15, 0), (16, 16, 0), (255, 255, 0), (256, 0, 1), (0x7FFF, 0xFF, 0x7F)])
def test_port_address_split(uni, sub, net):
    pkt = artnet.build_artdmx(bytes(2), universe=uni)
    assert pkt[14] == sub and pkt[15] == net
    assert artnet.parse_artdmx(pkt)["universe"] == uni


@pytest.mark.parametrize("kwargs", [dict(data=b""), dict(data=bytes(513)), dict(data=bytes(2), universe=0x8000),
                                    dict(data=bytes(2), sequence=256), dict(data=[300, 1])])
def test_bad_input_is_refused(kwargs):
    with pytest.raises(ValueError):
        artnet.build_artdmx(**kwargs)


def test_parse_round_trip_and_rejects_garbage():
    data = bytes(range(256)) + bytes(range(256))
    back = artnet.parse_artdmx(artnet.build_artdmx(data, universe=3, sequence=9))
    assert back == {"version": 14, "sequence": 9, "physical": 0, "universe": 3, "data": data}
    with pytest.raises(ValueError):
        artnet.parse_artdmx(b"NotArtNet" + bytes(20))
    with pytest.raises(ValueError):
        artnet.parse_artdmx(artnet.build_artdmx(bytes(10))[:-2])


def small_show():
    return {"name": "t", "fps": 30, "frames": 5, "universe": 2,
            "changes": [{"frame": 0, "changes": {"1": 100}}, {"frame": 3, "changes": {"1": 0, "512": 255}}]}


def test_universes_apply_changes_in_order():
    frames = list(artnet.universes(small_show()))
    assert [f for f, _ in frames] == [0, 1, 2, 3, 4]
    assert frames[0][1][0] == 100 and frames[2][1][0] == 100
    assert frames[3][1][0] == 0 and frames[3][1][511] == 255
    assert all(len(d) == 512 for _, d in frames)


def test_out_of_range_channel_is_refused():
    show = small_show()
    show["changes"][1]["changes"]["513"] = 1
    with pytest.raises(ValueError, match="out of range"):
        list(artnet.universes(show))


class FakeClock:
    def __init__(self):
        self.t = 100.0
        self.sleeps = []

    def now(self):
        return self.t

    def sleep(self, s):
        self.sleeps.append(s)
        self.t += s


def test_play_keeps_frame_timing_and_ends_with_blackout():
    clock = FakeClock()
    sent = []
    n = artnet.play(small_show(), sent.append, sleep=clock.sleep, clock=clock.now)
    assert n == 6 and len(sent) == 6
    parsed = [artnet.parse_artdmx(p) for p in sent]
    assert [p["sequence"] for p in parsed] == [1, 2, 3, 4, 5, 6]
    assert all(p["universe"] == 2 for p in parsed)
    assert parsed[-1]["data"] == bytes(512), "last packet is a blackout"
    assert clock.t == pytest.approx(100.0 + 4 / 30)
    assert all(s > 0 for s in clock.sleeps)


def test_sequence_wraps_from_255_to_1_never_0():
    show = {"fps": 60, "frames": 600, "changes": [{"frame": 0, "changes": {}}]}
    clock = FakeClock()
    seqs = []
    artnet.play(show, lambda p: seqs.append(p[12]), sleep=clock.sleep, clock=clock.now)
    assert 0 not in seqs
    assert seqs[254] == 255 and seqs[255] == 1


def test_real_udp_packets_reach_a_listener():
    rx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    rx.bind(("127.0.0.1", 0))
    rx.settimeout(2)
    port = rx.getsockname()[1]
    tx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    clock = FakeClock()
    artnet.play(small_show(), lambda p: tx.sendto(p, ("127.0.0.1", port)), sleep=clock.sleep, clock=clock.now)
    got = [artnet.parse_artdmx(rx.recv(1024)) for _ in range(6)]
    tx.close(); rx.close()
    assert got[0]["data"][0] == 100
    assert got[3]["data"][511] == 255


def test_plays_the_real_cue_stack_export(tmp_path):
    # Build the export with the JavaScript engine, then play it here: the two halves agree.
    out = tmp_path / "frames.json"
    js = ("const CS=require(process.argv[1]);const fs=require('fs');"
          "const s=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));"
          "fs.writeFileSync(process.argv[3],JSON.stringify(CS.exportFrames(CS.compile(s))));"
          "const c=CS.compile(s);fs.writeFileSync(process.argv[3]+'.check',JSON.stringify([...CS.stateAt(c,600).dmx]));")
    subprocess.run(["node", "-e", js, str(HERE.parent / "show.js"), str(HERE.parent / "examples" / "lantern-garden.json"), str(out)], check=True)
    show = artnet.load_export(str(out))
    frames = dict(artnet.universes(show))
    assert len(frames) == 1201
    assert list(frames[600]) == json.loads((tmp_path / "frames.json.check").read_text())


def test_cli_dry_run_and_bad_file(tmp_path, capsys):
    p = tmp_path / "f.json"
    p.write_text(json.dumps(small_show()))
    assert artnet.main([str(p), "--dry-run"]) == 0
    assert "Dry run: nothing sent" in capsys.readouterr().out
    bad = tmp_path / "bad.json"
    bad.write_text("{}")
    assert artnet.main([str(bad)]) == 2
