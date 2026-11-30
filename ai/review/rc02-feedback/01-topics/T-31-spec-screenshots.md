# T-31 Spec screenshots and visual references

- **Topic ID:** T-31
- **Source IDs:** SRC-102 (S9), SRC-114 (S21), SRC-115 (S22), SRC-124 (S31), SRC-125 (S32), SRC-127 (S34)
- **Framework area:** none: spec content (assumed, see Questions)
- **Related topics:** T-30 (SF retrospective item 9 cites S22), T-35 (DP §7 per-scenario note on PE-22: reference screenshots, Tracks FAB)

## Merged content

Advisory only (spec feedback):
- S9: screenshots show an email address in the header (acknowledged in ui-spec "Known
  differences"); "it means the screenshots were taken from a version with real auth; I'll be
  careful not to copy other details from screenshots that the text contradicts." (SRC-102)
- S21: layout, colors, toggles, badge, grid and footer match closely; one open choice: whether the
  notice card pushes content down or overlays it; it overlays, as screenshot 21 shows. (SRC-114)
- S22: SE-25 asks to reproduce screenshot 03's marks (`6★ 3✓`) but never says which sessions;
  guessed interested ids weren't in the schedule, so the checkpoint shows `6★` only. "Suggest
  listing the ids for every screenshot state." (SRC-115)
- S31: reference screenshots differ from the text beyond "Known differences": a different font
  (the brand wraps to 2 lines vs 3 on an iPhone-13 emulation); fonts are "the platform system UI
  font", so "pixel comparisons of wrapping are inherently unstable. Worth listing." (SRC-124)
- S32: screenshot states under-specified even for the builder's suite; concrete ids had to be
  picked; "same root problem as S22" (SRC-125).
- S34: "the Tracks FAB floats over mid-list cards (ui-spec only promises the *last* card stays
  clear via bottom padding). Not a defect, but a tester can't tell without the note." (SRC-127)

## Forced compromise (illustrative example)

- The SE-25 checkpoint shows `6★` only, because the interested-session ids for screenshot 03 are
  not given (SRC-115).

## Questions and assumptions

- Spec content; framework area assumed "none: spec content" (topic-list.md Q1, Q2; commented on
  G1 `ca-qoi`).
