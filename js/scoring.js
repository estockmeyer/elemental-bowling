// Ten-pin bowling scorecard: strikes, spares, and full 10th-frame bonus rules.

export class Scorecard {
  constructor() {
    this.frames = Array.from({ length: 10 }, () => []);
    this.frame = 0; // current frame index, 0-9
    this.over = false;
  }

  get currentRolls() {
    return this.frames[this.frame];
  }

  // pins: number of pins knocked down on this roll.
  // Returns { event, resetPins, frameAdvanced, gameOver } describing what should
  // happen on the lane next.
  recordRoll(pins) {
    if (this.over) return null;
    const f = this.frames[this.frame];
    f.push(pins);
    const res = {
      frame: this.frame,
      rollIndex: f.length - 1,
      pins,
      event: 'roll',
      resetPins: false,
      frameAdvanced: false,
      gameOver: false,
    };

    if (this.frame < 9) {
      const strike = f.length === 1 && pins === 10;
      const spare = f.length === 2 && f[0] + f[1] === 10;
      if (strike) res.event = 'strike';
      else if (spare) res.event = 'spare';
      else if (f.length === 2) res.event = 'open';
      if (strike || f.length === 2) {
        this.frame++;
        res.frameAdvanced = true;
        res.resetPins = true;
      }
    } else {
      // 10th frame: a strike or spare earns bonus rolls on a fresh rack.
      if (f.length === 1) {
        if (pins === 10) {
          res.event = 'strike';
          res.resetPins = true;
        }
      } else if (f.length === 2) {
        if (f[0] === 10) {
          if (pins === 10) {
            res.event = 'strike';
            res.resetPins = true;
          }
          // else: third roll comes on the remaining pins, no reset
        } else if (f[0] + f[1] === 10) {
          res.event = 'spare';
          res.resetPins = true;
        } else {
          res.event = 'open';
          this.over = true;
        }
      } else {
        // third roll
        const freshRack = (f[0] === 10 && f[1] === 10) || (f[0] !== 10 && f[0] + f[1] === 10);
        if (pins === 10 && freshRack) res.event = 'strike';
        else if (!freshRack && f[1] + pins === 10) res.event = 'spare';
        this.over = true;
      }
      res.gameOver = this.over;
    }
    return res;
  }

  // Cumulative score per frame; null where the score isn't determined yet.
  frameScores() {
    const rolls = [];
    this.frames.forEach((fr) => rolls.push(...fr));
    const out = [];
    let total = 0;
    let i = 0;
    let blocked = false;
    for (let f = 0; f < 10; f++) {
      if (blocked) {
        out.push(null);
        continue;
      }
      const fr = this.frames[f];
      if (fr.length === 0) {
        out.push(null);
        blocked = true;
        continue;
      }
      if (f === 9) {
        const done =
          fr.length === 3 || (fr.length === 2 && fr[0] !== 10 && fr[0] + fr[1] < 10);
        if (done) {
          total += fr.reduce((a, b) => a + b, 0);
          out.push(total);
        } else {
          out.push(null);
        }
        continue;
      }
      if (fr[0] === 10) {
        // strike: needs the next two rolls
        if (i + 2 < rolls.length) {
          total += 10 + rolls[i + 1] + rolls[i + 2];
          out.push(total);
        } else {
          out.push(null);
          blocked = true;
        }
        i += 1;
      } else if (fr.length >= 2) {
        if (fr[0] + fr[1] === 10) {
          // spare: needs the next roll
          if (i + 2 < rolls.length) {
            total += 10 + rolls[i + 2];
            out.push(total);
          } else {
            out.push(null);
            blocked = true;
          }
        } else {
          total += fr[0] + fr[1];
          out.push(total);
        }
        i += 2;
      } else {
        out.push(null);
        blocked = true;
      }
    }
    return out;
  }

  total() {
    const scores = this.frameScores();
    for (let f = 9; f >= 0; f--) {
      if (scores[f] !== null) return scores[f];
    }
    return 0;
  }

  // Display symbols ('X', '/', '–', digits) for a frame's rolls.
  frameSymbols(fIdx) {
    const fr = this.frames[fIdx];
    const sym = (v) => (v === 0 ? '–' : String(v));
    const out = [];
    for (let k = 0; k < fr.length; k++) {
      const v = fr[k];
      if (fIdx < 9) {
        if (k === 0) out.push(v === 10 ? 'X' : sym(v));
        else out.push(fr[0] + v === 10 ? '/' : sym(v));
      } else {
        if (k === 0) {
          out.push(v === 10 ? 'X' : sym(v));
        } else if (k === 1) {
          if (fr[0] === 10) out.push(v === 10 ? 'X' : sym(v));
          else out.push(fr[0] + v === 10 ? '/' : sym(v));
        } else {
          const freshRack =
            (fr[0] === 10 && fr[1] === 10) || (fr[0] !== 10 && fr[0] + fr[1] === 10);
          if (freshRack) out.push(v === 10 ? 'X' : sym(v));
          else out.push(fr[1] + v === 10 ? '/' : sym(v));
        }
      }
    }
    return out;
  }
}
