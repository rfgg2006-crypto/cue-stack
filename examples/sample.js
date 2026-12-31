// Same show as lantern-garden.json, so the page works when opened straight from disk.
// A test checks the two never drift apart.
window.CueStackSample = {
  "name": "Lantern Garden (sample show)",
  "fps": 30,
  "duration": "00:00:40:00",
  "universe": 0,
  "safety": {
    "workLight": 180
  },
  "fixtures": [
    {
      "id": "lantern-left",
      "name": "Left lantern",
      "type": "rgb",
      "address": 1
    },
    {
      "id": "lantern-right",
      "name": "Right lantern",
      "type": "rgb",
      "address": 4
    },
    {
      "id": "moon",
      "name": "Moon wash",
      "type": "dimmer",
      "address": 7
    },
    {
      "id": "fog",
      "name": "Low fog",
      "type": "fog",
      "address": 8
    },
    {
      "id": "fountain",
      "name": "Fountain jets",
      "type": "water",
      "address": 9
    }
  ],
  "cues": [
    {
      "id": "Q1",
      "label": "Moon rises",
      "at": "00:00:00:00",
      "fade": 4,
      "fixture": "moon",
      "values": {
        "level": 140
      }
    },
    {
      "id": "Q2",
      "label": "Fog rolls in",
      "at": "00:00:02:00",
      "fade": 3,
      "fixture": "fog",
      "values": {
        "output": 200
      }
    },
    {
      "id": "Q3",
      "label": "Left lantern wakes",
      "at": "00:00:05:00",
      "fade": 2,
      "fixture": "lantern-left",
      "values": {
        "r": 255,
        "g": 170,
        "b": 60
      }
    },
    {
      "id": "Q4",
      "label": "Right lantern answers",
      "at": "00:00:07:15",
      "fade": 2,
      "fixture": "lantern-right",
      "values": {
        "r": 255,
        "g": 170,
        "b": 60
      }
    },
    {
      "id": "Q5",
      "label": "Fog thins",
      "at": "00:00:10:00",
      "fade": 5,
      "fixture": "fog",
      "values": {
        "output": 40
      }
    },
    {
      "id": "Q6",
      "label": "Lanterns turn mint",
      "at": "00:00:14:00",
      "fade": 3,
      "fixture": "lantern-left",
      "values": {
        "r": 127,
        "g": 240,
        "b": 207
      }
    },
    {
      "id": "Q7",
      "label": "Mint answer",
      "at": "00:00:14:10",
      "fade": 3,
      "fixture": "lantern-right",
      "values": {
        "r": 127,
        "g": 240,
        "b": 207
      }
    },
    {
      "id": "Q8",
      "label": "Fountain leaps",
      "at": "00:00:18:00",
      "fade": 0,
      "fixture": "fountain",
      "values": {
        "valve": 255
      }
    },
    {
      "id": "Q9",
      "label": "Moon brightens",
      "at": "00:00:18:00",
      "fade": 1,
      "fixture": "moon",
      "values": {
        "level": 255
      }
    },
    {
      "id": "Q10",
      "label": "Fountain rests",
      "at": "00:00:24:00",
      "fade": 0,
      "fixture": "fountain",
      "values": {
        "valve": 0
      }
    },
    {
      "id": "Q11",
      "label": "Coral goodnight",
      "at": "00:00:26:00",
      "fade": 4,
      "fixture": "lantern-left",
      "values": {
        "r": 255,
        "g": 138,
        "b": 151
      }
    },
    {
      "id": "Q12",
      "label": "Coral goodnight",
      "at": "00:00:26:00",
      "fade": 4,
      "fixture": "lantern-right",
      "values": {
        "r": 255,
        "g": 138,
        "b": 151
      }
    },
    {
      "id": "Q13",
      "label": "Fog off",
      "at": "00:00:30:00",
      "fade": 2,
      "fixture": "fog",
      "values": {
        "output": 0
      }
    },
    {
      "id": "Q14",
      "label": "Lanterns sleep",
      "at": "00:00:34:00",
      "fade": 5,
      "fixture": "lantern-left",
      "values": {
        "r": 0,
        "g": 0,
        "b": 0
      }
    },
    {
      "id": "Q15",
      "label": "Lanterns sleep",
      "at": "00:00:34:00",
      "fade": 5,
      "fixture": "lantern-right",
      "values": {
        "r": 0,
        "g": 0,
        "b": 0
      }
    },
    {
      "id": "Q16",
      "label": "Moon sets",
      "at": "00:00:35:00",
      "fade": 5,
      "fixture": "moon",
      "values": {
        "level": 0
      }
    }
  ]
};
