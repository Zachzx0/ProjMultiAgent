# Director execution notes

User scope remains: automatically complete prologue plus C001–C010, 3000–4000 Han body characters per chapter, web-researched technical details, multi-agent-novel skill. Do not stop after an intermediate chapter. Root is director and sole state/canon/approved-chapter writer. Preserve approved bytes. User has authorized ongoing completion; no new approval is needed for ordinary chapter production.

Workspace: F:/Project/Github/ProjMultiAgent/novels/lieyue-private-gravity. Read state/run-state.yaml for current milestone. Current detailed canon is in canon/continuity-ledger.md, with chapter appendices; outline/outline.md and outline/story-ledger.md are approved and immutable.

## Reusable agents in this run

- packet_current: outline_writer; produces next chapter packet only after previous approval.
- environment_current: environment_writer; produces selected environment prose beats.
- c002_repair: chapter_integrator; despite legacy task name, now writes each current chapter's integrator-owned beats and final integration.
- continuity_current: continuity_editor; independent report only.
- review_current: review_editor; independent level 6 review only.

If agents are missing after session recovery, recreate the same custom roles. Do not assume completed agent tasks are still running.

## Efficient chapter workflow

Since C003, only environment is selected as specialist; character/dialogue constraints are fully specified in the packet and existing core-cast bible. This follows skill's non-mandatory role selection. Keep approved outline beat ownership. lane_modes keys must exactly match assigned_roles, so only environment: prose; do not add chapter_integrator there.

Packet additionally authorizes work/<ID>/integrator-beats.r00.md. Environment and integrator's OWNED beats can be prewritten in parallel. Final integration waits for validated environment. source_artifacts in integration manifest must contain exactly environment; auxiliary integrator beats are documented separately in manifest. Total aim 3600–3800 within each frozen chapter's range. Integrated file may remain status produced; environment output must be status validated before integration. Writer validation is layer readiness, not chapter approval.

Sequence: next packet -> root registers packet -> parallel environment and integrator-owned beats -> root validates layer and sets chapter_integration -> integrator final assembly+manifest -> root continuity_review -> independent continuity PASS -> root chapter_review -> review_editor PASS + review_gate.py -> root exact-byte chapter commit and canon merge -> validator chapter_approved -> next chapter.

Reports may be concise but must retain hash bindings, four explicit hard gates, all 8 scores, evidence, deltas, and required fixes. Avoid unnecessary re-research or repeated long source dumps. Existing research is sufficient, including 54 sources and four TECH notes. Scientific uncertainty/fiction boundaries remain in canon and final/research-note.md.

## Mechanical transaction helper

Bundled Python 3 path: C:/Users/Zachz/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe

System python is Python 2; never use it. Bundled runtime currently lacks PyYAML globally. A scoped PyYAML install exists in work/runtime-deps. Set PYTHONPATH to the absolute workspace/work/runtime-deps in each shell call.

work/director_transition.py NEVER writes files directly. It reads YAML, hashes artifacts and prints JSON {phase,patch}. Root calls it with exec_command, parses output, and applies patch using tools.apply_patch in the SAME functions.exec. Avoid emitting full patch to the model. max_output_tokens 27000 or larger as state grows. All actual local edits use apply_patch.

Actions:

- packet packets/<ID>.v001.md
- layers (reads current selected environment.r00.md, registers validated task and hashes)
- integrated work/<ID>/integrated.rNN.md work/<ID>/integration-manifest.rNN.md
- continuity continuity/<ID>.rNN.md
- gate reviews/<ID>.rNN.md (prints review_gate result only; inspect decision before approval)
- review reviews/<ID>.rNN.md
- commit work/<ID>/canon-delta.md (director-owned candidate delta must have been checked against exact target and continuity report)

Helper commit asserts no approved file already exists, verifies review and continuity, copies reviewed candidate text via apply_patch, appends director delta to canon ledger, promotes relevant timeline rows, archives historical tasks with explicit disposition, writes checkpoint/events/state last. Never use commit to overwrite approved prose. After each approval run .agents/skills/multi-agent-novel/scripts/validate_novel.py <workspace> --expect-phase chapter_approved. The helper has no auto-approval logic: root must inspect actual reviews and gate result first.

For continuity failure before editing review, phase chapter_integration is used for repair routing; validator's chapter_revision requires an editing review plus continuity PASS and is unsuitable for an initial continuity failure. Any revised target uses new integrated.rNN and manifest.rNN, exact new hashes, and fresh/rebound independent continuity. Never reuse an old passing report for changed text.

## Final completion

Chapter IDs: C001–C003 are V01-S01; C004–C007 V01-S02; C008–C010 V01-S03.

Only ten chapter .md files belong under chapters/, besides _template. Prologue remains final/prologue.md, hash d971da49947764150fe0a445ab63e5964db72ef83220c70e4b6276fcca750360.

work/package_manuscript.py requires ten approved chapters and matching reviews, strips only metadata/beat comments, and prepares clean manuscript.md, manuscript.txt, manuscript-manifest.yaml. It prints JSON apply_patch transaction, never writes directly. Optional single path argument (e.g. final/manuscript.md) emits only that artifact, useful to avoid huge output truncation. Run individually for each of the three outputs with sufficient max_output_tokens. All chapter counts are independently checked. Research note already exists at final/research-note.md. Do not regenerate approved prose while packaging.

Before final manifest, reconcile canon/timeline joint C008→C009 and C009/C010 rows based on actual evidence (helper promotes only exact single-chapter rows). Check object chains and hook deadlines against story-ledger. Final review_editor independently verifies assembled manuscript against approved chapters, all counts/hash bindings, ending/canon/intentional open questions and final front matter. Root runs gate, writes complete state, final review bindings, completion checkpoint and event bound to FINAL MANIFEST HASH. Final manifest expects last_checkpoint CP-LIEYUE-COMPLETE-v001. All registered tasks must be committed, stale_artifacts empty, and four counts (open_blockers/overdue_hooks/overdue_payoffs/unresolved_mandatory_questions) zero. Then validate_novel.py --expect-phase complete. Open manuscript in Codex if useful. Final response Chinese, concise, with manuscript and technical-note links and count range; do not paste whole 10-chapter novel into chat.
