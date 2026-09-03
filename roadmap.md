# Roadmap

## In progress — paper/live + strategy formats
- [ ] `strategies.mode` ('paper' | 'live', default paper), `strategies.raw_text`, `proposals.mode`
- [ ] Pessimistic paper fill engine (fill at ask, cap at displayed depth, rest below ask, tick + orderMinSize)
- [ ] Paper settles from the same Gamma resolution read; feeds calibrateEdgeFloor
- [ ] Every money surface labelled PAPER or LIVE, never mixed; dashboard shows two books
- [ ] Strategy by spreadsheet (.xlsx/.xls), parsed server-side, size-capped, rows rejected with reasons
- [ ] Strategy in plain English via the AI gateway, stored in `raw_text`
- [ ] One validator and one confirmation step across all three formats
- [ ] Template files at `strategies/strategy-template.csv` and `.xlsx`

## Next — hire flow (requested 2026-09-03)
- [ ] Wallet connect + nonce/`personal_sign` verified server-side with viem (proves an address only)
- [ ] Robinhood Chain (id 4663) owner map over ids 1..2222 via Multicall3, cached server-side with a read timestamp
- [ ] Hire: "one agent, everything" or "assign per TEMP"; rank-gated desks with the required rank named
- [ ] `assignments` table + RLS; `hired` and `assignment_changed` ledger events
- [ ] Scheduled `runDesk` (default every 30 min, switchable from `/agency`) — proposing only, never execution
- [ ] Per-TEMP live status in the work log; a silent run still writes one line
- [ ] In-app Approve/Reject modal sharing the emailed path's re-price/cap/supervisor logic (extract once)
