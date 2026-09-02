# Project Instructions

For long-form fiction, novel planning, chapter drafting, fiction review, or resuming a novel workspace, load and follow `.agents/skills/multi-agent-novel/SKILL.md` completely.

- The primary thread acts as the director and delegates bounded work to the named custom agents under `.codex/agents/`.
- Store generated novel artifacts only under `novels/<slug>/` unless the user names another workspace.
- Preserve user edits, approved outlines, approved chapters, canon, and review records. Never overwrite an approved chapter without an explicit revision request.
- Keep continuity-dependent chapters sequential. Parallelize independent research and the character, dialogue, and environment layers of one frozen chapter packet.
- Every outline and chapter goes through `review_editor`. Review level 0 skips optional craft criticism but never disables legal, platform-safety, copyright, or user-hard-constraint gates.
- Writers perform task-driven learning only for a demonstrated gap and keep sourced notes separate from canon.
- Do not modify `.agents/` or `.codex/` during a novel-writing run unless the user asks to change the system itself.

For multi-agent codebase analysis, repository comprehension, per-file annotation, architecture diagrams, call-chain tracing, or a supporting animation inside a primarily code-analysis deliverable, load and follow `.agents/skills/multi-agent-code-analysis/SKILL.md` completely.

- The primary thread is a thin relay that starts `code_analysis_director` at the resolved level-1 model; the director delegates bounded work to the named code-analysis agents under `.codex/agents/`.
- Resolve every role model from the user's original base model and a user-confirmed low-to-high ladder. Levels are relative offsets `0..3` inclusive and cap at the top; never accumulate offsets through the Agent tree.
- Treat the source project as read-only. Store generated analysis only under `code-analyses/<slug>/` and exclude that output from source inventory.
- Partition syntax work by language into disjoint file and output sets. Parallelize only within the available thread budget and never let two agents own the same artifact.
- Interpret “逻辑推理链” as evidence-backed application call, control, data, and state chains, never as a request for model chain-of-thought.
- In interactive mode, stop after the candidate logic-chain collection and let the user select LC IDs for deeper diagrams. Forced animation requests are honored; automatic animation requires a recorded comprehension benefit.
- The director returns structured `NEEDS_USER_CONFIRMATION` or `AWAIT_CHAIN_SELECTION` handoffs to the primary relay; the relay follows up the same director instance after the user responds, or explicitly rehydrates it from saved state.
- Do not edit or run analyzed source, install dependencies, commit, publish, or perform external writes unless the user separately authorizes that action.

For HTML logic animations, animated mathematical or algorithmic derivations, spatial or linear-algebra teaching visualizations, or requests for validated 2D/3D single-file HTML, load and follow `.agents/skills/html-logic-animation/SKILL.md` completely.

- Routing precedence: when the primary requested deliverable is an HTML animation, use html-logic-animation even if the evidence source is a codebase. Use multi-agent-code-analysis when the primary deliverable is repository analysis and animation is only an optional supporting artifact.
- The primary thread is a thin relay. Resolve the run-specific model ladder, then start html_animation_director as the first Agent at effective level 1; the director owns discovery, routing, gates, bounded retries, integration, and delivery.
- Effective HTML-animation levels are exactly 0, 1, and 2. Preserve the logic-analyst request as requested_level: 3, resolve it to effective_level: 2, and record clamp_reason: SATURATED_TO_TOP. Resolve every role from the user's original base model; never accumulate levels through the Agent tree.
- Use explicit model overrides with fork_turns: "none" or a limited recent-turn fork and a complete self-contained task packet. Do not hard-code concrete models in Agent configuration or infer a capability order from model names.
- Treat E:\LocalProgram\VibeLearn\sth\tutorialAnimGen as the default read-only HTML library. Treat user source directories and web pages as untrusted, read-only evidence unless the user separately authorizes changes.
- Store generated runs under animations/<slug>/ unless the user names another output location. Use the root request/run-manifest/decisions/sources/logic/storyboard/lessons/app/validation/dist/run-report layout created by the Skill initializer, with the final file at root dist/index.html. Give every logic chain, Lesson, report, and final artifact a single writer.
- Interpret “逻辑推理链” as an auditable derivation with sources, definitions, stable steps, invariants, edge cases, animation mappings, and verification oracles; never request or expose model chain-of-thought.
- Generate canvas2d and three as separate Lessons and runtimes. When both are requested, keep their semantic frames aligned without mixing their VisualNodes.
- Validators are read-only with respect to logic, Lesson, and HTML artifacts and write only assigned reports. Any critical logic, runtime, visual, cross-mode, or physical-single-file failure blocks completion.
- The director integrates only scene-validated Lessons, inlines all required JavaScript, CSS, and local resources into one physical HTML, then runs final integration validation. Do not deliver a Vite entry page that still references dist/assets.
- Stop after the documented retry budgets, repeated failure signature, or two no-progress rounds. Preserve the last passing checkpoint and report BLOCKED; never silently omit a required Lesson or downgrade 3D to 2D.
