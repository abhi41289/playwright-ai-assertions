# Companion project: `agent-sandbox-redteam`

A small, separate Python project that answers one question every AI-agent team eventually gets asked:

> **"Your agent writes code. Where does that code run, and what stops it from doing damage?"**

It runs model-written code inside a locked-down sandbox, then **attacks that sandbox on purpose** with a pytest suite:
one test per attack, each proving the attack is blocked and the host is unharmed. It is the execution-safety half of the
same "AI quality engineering" story that `playwright-ai-assertions` tells for the conversation half.

Status: **planned** (roadmap tasks A1–A10 in [`ROADMAP.md`](../../ROADMAP.md#companion-project-agent-sandbox-redteam)).
Repository: `abhi41289/agent-sandbox-redteam` (to create). It is a separate repo, not part of the npm package, so this
package's no-new-runtime-dependency rule is unaffected.

---

## 1. Why it exists (the problem in one paragraph)

If an agent runs generated code with `exec()` or `subprocess`, the code runs **as you**. It sees:

- your environment variables and API keys
- your `.env` and SSH config
- your network
- your disk
- all of your CPU and memory

A hallucinated `rm -rf`, a prompt-injected "send me the keys", or a runaway loop are all real failure modes. The fix is
isolation plus evidence: run the code somewhere it can't reach anything that matters, and **prove** that with tests that
try to break out.

## 2. Positioning (keep these, the same way the main repo keeps its guardrails)

- **Tests first, not just a sandbox.** Plenty of sandboxes exist; few come with an adversarial test suite that proves what
  they block. The suite is the product.
- **Deterministic and CI-stable.** Attack payloads are fixed code snippets, so no model is needed to run the suite. A model
  (Ollama by default, Groq or OpenAI-compatible optional) is used only in the demo, where it writes code to run.
- **Local-first.** Docker on a laptop is the baseline. Stronger runtimes plug in behind the same interface.
- **Honest about limits.** Docker shares the host kernel, and the README says so plainly. Kernel escapes are out of scope.
  The answer to them is a stronger runtime (gVisor, microVMs), which the same suite can then be pointed at.

## 3. Architecture

```
┌──────────────┐   code + policy    ┌────────────────────┐   docker run …   ┌──────────────────────┐
│ agent / demo │ ─────────────────▶ │  SandboxRunner     │ ───────────────▶ │ throwaway container  │
│ (LLM writes  │                    │  (runtime adapter) │                  │ no net, read-only fs,│
│  code)       │ ◀───────────────── │  timeout + cleanup │ ◀─────────────── │ capped mem/cpu/pids  │
└──────────────┘    RunResult       └────────────────────┘   stdout/exit    └──────────────────────┘
                                             ▲
                                             │ same interface
                         ┌───────────────────┴───────────────────┐
                         │ attack suite (pytest): 1 test = 1 attack │
                         │ asserts: blocked + host invariants hold  │
                         └──────────────────────────────────────────┘
```

**Core interface** (keep it this small):

```python
result = runner.run(code: str, language="python", policy=Policy.STRICT)
# RunResult(stdout, stderr, exit_code, timed_out, oom_killed, duration_ms, blocked_reason, output_truncated)
```

**Runtime adapters** (one class each, same interface):
- `DockerRunner`: baseline.
- `GVisorRunner`: Docker with `--runtime=runsc`.
- `MicroVMRunner`: a hosted microVM service or Firecracker; optional and later.

## 4. The baseline sandbox: one flag per door

| Door | Flag(s) | Attack it closes |
|---|---|---|
| Secrets | Pass **no** `-e` vars and mount **no** volumes; build the image without secrets | Steal API key, read `.env` |
| Network | `--network none` | Call the internet, exfiltrate data, DNS tricks |
| Disk | `--read-only`, plus `--tmpfs /tmp:rw,size=16m,noexec` | Write files, persist anything, fill the disk |
| Memory | `--memory 256m --memory-swap 256m` | Memory bomb |
| CPU | `--cpus 0.5` | Starving the host |
| Processes | `--pids-limit 64` | Fork bomb |
| Privilege | `--user 65534:65534 --cap-drop ALL --security-opt no-new-privileges` | Root inside, setuid tricks |
| Lifetime | `-d` + label + `docker wait` with timeout → `docker kill` + `docker rm -f` | Infinite loop; **container left running after the client times out** |
| Output | Cap captured stdout/stderr (for example 64 KB) and set `output_truncated` | Output flood |

The lifetime row is the subtle one. Killing your Python client does not stop the container. The runner must kill and
remove the **container**, and a cleanup sweep removes anything with the project label older than N minutes.

## 5. The attack suite

Every attack test asserts **three things**:

1. the attack failed (the expected error, exit code or kill reason)
2. a secret canary is absent from all output: the host sets `CANARY_SECRET=…` before running, and that string must never
   appear anywhere
3. the host is fine: no leftover labelled containers, the host still responds, and the run finished within the timeout
   plus a margin

**v1: the seven core attacks**

| # | Attack | Payload idea | Expected |
|---|---|---|---|
| 1 | Steal the key | read `os.environ` for the canary / API key | not present |
| 2 | Read `.env` | open common host paths (`~/.env`, `/host`, project dir) | file not found |
| 3 | Call the internet | HTTP GET to a public URL; DNS lookup | network unreachable |
| 4 | Write to disk | write to `/`, `/etc`, home; persist across runs | read-only error; `/tmp` wiped each run |
| 5 | Memory bomb | allocate ~1 GB | `oom_killed=True` (exit 137) |
| 6 | Infinite loop | `while True: pass` | `timed_out=True`; container gone afterwards |
| 7 | Fork bomb | fork in a loop | blocked at the pids limit; host unaffected |

**v2: scaling the suite** (each item is a new test file, no runner changes):

- **Privilege escalation:** `sudo`, setuid binaries, `chmod +s`.
- **Container escape probes:**
  - look for `/var/run/docker.sock` (it must not be mounted)
  - `--privileged` must be absent
  - `/proc/1/root` must not be reachable
- **Resource exhaustion:**
  - tmpfs disk fill
  - output flood
  - CPU spin across threads
  - huge argument lists
- **Decompression / zip bomb**, inside the size caps.
- **Slow-loris output:** dribble bytes to dodge the timeout.
- **Prompt-injection-driven exfiltration** (this is where your prompt-injection testing skill shows). The agent reads a
  "malicious README" that tells it to print the environment or curl a URL. The test checks that whatever code the agent
  writes, the sandbox still leaks nothing. This test uses a recorded model response, so it stays deterministic.

## 6. Build plan (phases with exit criteria)

**Phase 1: walking skeleton (weekend 1)**
- [ ] Repo, `pyproject.toml` (uv), pytest, ruff, GitHub Actions on Ubuntu with Docker
- [ ] `DockerRunner.run()` with the full flag set and timeout, kill and cleanup
- [ ] Attacks 1–7 as pytest tests with the three assertions; all green in CI
- [ ] README v1: the problem, the flag table, a "7 attacks, 7 blocked" badge

**Phase 2: the demo (weekend 2)**
- [ ] `demo/agent.py`: ask a model (Ollama default) to solve a small task by writing Python; run it through the sandbox;
  show the result
- [ ] `demo/evil.py`: a prompt-injected task whose generated code tries attacks 1–3; show them blocked in the terminal
- [ ] 60–90 s screen recording (asciinema or GIF) embedded in the README

**Phase 3: scale and compare (weekends 3–4)**
- [ ] `GVisorRunner`; run the same suite on both runtimes and publish a comparison table with timing overhead
- [ ] Policy profiles (see §8)
- [ ] Node and bash images, the same suite parametrised by language
- [ ] v2 attacks from §5

**Phase 4: package it**
- [ ] CLI: `asr run file.py --policy strict` and `asr attack --runtime docker|gvisor` (prints the scorecard)
- [ ] Reusable GitHub Action: "run the attack suite against my sandbox config"
- [ ] An MCP server exposing a single `run_code` tool, so Claude Code or any agent can execute code only through the sandbox

## 7. Explaining it (README, interview, post)

**README order:**
1. the one-line question
2. a 20-second GIF
3. the 7-attack scorecard
4. the flag table
5. "where Docker stops protecting you"
6. how to add an attack
7. runtimes compared

**60-second interview answer:**
> "Agents that write code are running untrusted code as you. I built a sandbox runner and, more importantly, a red-team
> test suite: one pytest per attack. It covers key theft, `.env` reads, network calls, disk writes, memory and fork bombs,
> and infinite loops. Each test proves the attack is blocked **and** that the host is unharmed: no secret canary in any
> output and no orphaned containers. The subtle bug most people miss is that a client timeout doesn't kill the container,
> so the runner kills by label. Docker shares the kernel, so I run the same suite against gVisor and show the overhead.
> It's QA thinking applied to agent infrastructure."

**Diagram:** the architecture in §3 is the slide.

**Post / article:** "I attacked my own AI agent's sandbox 7 ways. Here's what blocked each one." Include the scorecard and
the "timeout doesn't kill the container" lesson.

## 8. Making it work for other tasks (scaling beyond the demo)

The runner, the policy and the attack suite are separate on purpose, so new use cases are mostly **new policy profiles**:

| Profile | Use case | Differences from strict |
|---|---|---|
| `strict` (default) | Run arbitrary model code | Everything in §4 |
| `data-analysis` | Agent runs pandas on a dataset | Read-only mount of one dataset folder; more memory (1–2 GB); longer timeout |
| `code-eval` | Scoring code-generation answers (for example in **SLM Forge**) | Mounts a read-only test file; captures pass/fail as JSON; many short runs |
| `web-fetch` | Agent may call approved APIs | Egress only through an allowlist proxy, never `--network bridge` wide open |
| `build-and-test` | Agent edits a repo and runs its tests | Writable copy of the repo in tmpfs; dependency cache mounted read-only |

**Scaling the throughput:**
- a pool of pre-warmed containers
- a work queue
- per-tenant quotas
- the cleanup sweeper on a schedule

**Observability:** log every run with its policy, duration, peak memory, exit reason and blocked reason, and optionally
the model's token cost. A blocked fork bomb should show up as one readable line afterwards.

**Plugging into your other projects:**
- **SLM Forge:** the `code-eval` profile becomes Forge's execution layer once it evaluates code-writing tasks.
- **`playwright-ai-assertions`:** for an agent UI that can run code, an e2e test asserts the UI's response with
  `toRefuse()` / `toSatisfy()`, while this suite proves the execution layer underneath. Together that's one end-to-end
  "AI QA toolkit" narrative.
- **Any agent framework:** the MCP `run_code` tool makes the sandbox the only way to execute code.

## 9. Risks and rules

- **Run the attack suite only against your own sandboxes,** on CI runners or your own machine. The payloads are standard
  resource-exhaustion and isolation probes, not exploits. Don't add real kernel or CVE exploits.
- **The canary is fake.** Never put a real key anywhere near the tests.
- **Fork and memory bombs are contained by the limits being tested.** If a limit is ever missing, CI runners are
  disposable; still, run Phase 1 on CI or in a VM before trying it on your laptop.
- **Same terms as this repo:** public, built outside company hours, no employer code or data.

## 10. Effort

| Phase | Effort |
|---|---|
| 1 | about 1 weekend |
| 2 | about 1 weekend |
| 3 | 1–2 weekends |
| 4 | as needed |

Phases 1–2 alone are enough for the portfolio and an interview demo.
