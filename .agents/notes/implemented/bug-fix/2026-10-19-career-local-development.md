# Agent Note: Career local development composition

Status: implemented

## Problem

Career packages declare source projects but are absent from the root Host references and source aliases. Their tests import source files into the aggregate project, and package imports resolve to missing build artifacts. The preset-only directory also matches the bundler's package glob despite lacking a package manifest. A Career-only profile lacks the Web app's HTTP and domain storage services.

## Decision

Career packages participate in the Host aggregate and source alias map, and each package references its declared workspace dependencies. The bundler excludes the preset-only directory. Resume parser fixtures use the current text-block schema and explicitly type mutable resume documents.

The CLI depends on the Career application bundle. `pnpm run dev:career` initializes a project-local profile with explicit base, Web app, and Career app layers; bundle metadata does not imply inheritance. The static JobFindsMe row remains disabled; the portal recommendation switch owns the dynamic MCP process. Existing profile files remain user-owned. The launcher uses `.dsh-build/career-local` unless `DSH_HOME` selects another home.

## Manual model configuration

The Career portal accepts provider routes and exact model IDs as text. Custom OpenAI-compatible routes are declared through the existing `llm-pi-ai` settings with an explicit endpoint, protocol, credential reference, and model entry. The form does not depend on catalog discovery. State readback includes the saved endpoint but never credential values. The integration test boots an isolated profile and asserts the exact outbound model ID and authorization against a local upstream.

## Resume fact classification

Resume intake requests explicit semantic categories even when a parsed source block mixes sections. The raw-paragraph fallback is removed: after one correction attempt, invalid model output fails before facts or a base version are published. Source references identify existing parsed blocks, and numbered paragraph placeholders are rejected. The response token budget is configurable through `maxOutputTokens`.

The portal uses a single category mapping for initial confirmation sections, tab counts, and filters. Identity, contact, and summary share basic information; language shares skills; remaining types belong to other. Existing confirmed facts remain intact.

The assembled-profile regression uploads a synthetic mixed-section DOCX, asserts stored fact types and source version creation, and checks invalid model output leaves existing facts and versions unchanged. Browser checks exercise counts and filters for every supported fact type and the initial confirmation sections.

## Recommendation lifecycle and runtime

The portal owns one recommendation run with an AbortController. Enabling validates confirmed profile facts and a target role, prepares the runtime, mounts the existing MCP bridge, and searches with a local confirmed-fact snapshot. Completion schedules the next non-overlapping run after the configured interval. Disabling aborts work, disposes the bridge, and awaits task completion before acknowledging stopped state. Cancellation checks prevent later job imports. Preference saves do not enable a disabled recommender; when enabled, saving preferences cancels the old run and starts a replacement. Process restarts start disabled.

uv 0.8.22 is extracted from an official digest-verified PyPI wheel without requiring system Python. It creates managed Python 3.12 and installs the bundled MIT-licensed JobFindsMe 0.12.4 wheel after checking its pinned SHA-256. Upstream releases from 0.13 onward have a desktop product contract and are not automatic upgrades. Installation failures leave other portal functions available and can be retried by enabling the switch again. Credentials are scrubbed from installer subprocess environments.

The assembled integration test substitutes only the external MCP process, observes confirmed-fact transfer and durable job import, verifies repeat enable requests share a run, and confirms stopping a blocked search kills its process without subsequent searches. A real MCP handshake validates the automatically installed release and its tool registry.

## JobFindsMe profile format

Confirmed facts are serialized with separate headings for basic information, education, work, projects, skills, and certificates. JobFindsMe's deterministic parser needs standalone section headings to recognize education/work/project facts; flat label-value text without catalog skill keywords produces `no supported profile facts found`. The real-parser regression reproduces this failure with a synthetic designer profile and verifies the sectioned snapshot yields education, work, and project records. The recommendation control is a compact 76-by-36-pixel switch with a rectangular track, a square sliding thumb, and an accessible checked state.

## Prerequisite-first matching

Scoring checks formal experience and hard preference conflicts before applying configurable skill/preference/experience weights. Serious experience gaps cap at 19, other hard conflicts at 39, and missing essential evidence or smaller experience shortfalls at 69. Preferred clauses remain soft. Only confirmed facts contribute; internship/project/education spans are excluded from formal employment and overlapping month ranges are merged.

MCP imports fetch full cached job details and retain minimum experience and recruitment metadata instead of relying on a 400-character excerpt. Cached model analyses are rescored against the current deterministic policy on every read, retaining qualitative evidence without preserving obsolete scores. Cards display numeric scores and primary reasons and sort by score. Model text cannot override prerequisite caps.

Behavioral tests cover graduate versus five-to-ten-year jobs, preferred requirements, date overlap, internships and missing information. The assembled recommendation test imports an external MCP job and asserts a confirmed graduate receives a low score and an explicit year mismatch.

## Preference editing

The job recommendation page opens a modal seeded from the saved preference. Draft recruitment type and exclusion selections are separate from onboarding state, and cancelling discards them. Saving sends all fields, recalculates matches, and restarts an enabled recommendation task after stopping its old search. The API preserves recruitment type and exclusion fields omitted by legacy callers. Salary labels explicitly describe the acceptable minimum monthly salary.

The assembled recommendation test changes preferences while an MCP search is blocked and observes a new search with the saved preference. Browser checks verify field seeding, cancelled drafts, complete save payloads, and reopening saved values without touching real user preferences.

## MCP detail result serialization

JobFindsMe 0.12.4 returns a Pydantic `JobDetails` from `get_jobs`, but that tool lacks an output schema and the registry attempts `json.dumps` before the transport's model serializer runs. This produces protocol error -32603 when retrieving full job details. The application-owned Python entry normalizes only the get_jobs handler result with `model_dump(mode="json")` before registry encoding; the pinned upstream wheel remains unmodified. The same entry is used for current installs and future automatic installs.

The regression exercises the actual pinned registry with a Pydantic detail result. A real MCP call against an isolated copy of the populated cache verifies both structured content and text contain valid JSON without changing the original database or invoking external search.

## Resume optimization workbench

The Career portal uses the exported Figma Make layout as a local reference: a compact toolbar, independently scrolling resume preview, and JD/fact proposal panels. It renders actual task/base/snapshot data and never substitutes the reference's sample resume. A task selector and new-task dialog support multiple job-specific drafts.

The portal model orchestration generates bounded, structured proposals from the frozen task profile and job snapshot using the selected Career model. It validates the complete batch before persistence, deduplicates concurrent requests per task, and aborts model requests on disposal. Generation never approves proposals. The optimizer owns preview derivation, review reset, draft revisions, conflict checks and export gating. Resetting a patch in an applied task reopens the draft, while old versions and artifacts remain immutable. Fully rejected suggestions export the unmodified base document.

The assembled application regression covers model-generated suggestions, pending-export denial, immediate approval preview, reset, manual editing, saved draft revisions surviving an application restart and a real downloadable DOCX. Unit checks cover frozen exported versions and conflicting paragraph modifications. Browser checks use synthetic data to validate the interaction sequence and desktop/mobile layouts without changing user records.

## Alternatives considered

**Install the latest upstream release or keep MCP always running.** Latest releases are desktop builds, while an always-running synchronous MCP process cannot be stopped reliably by cancelling only its HTTP caller. A fixed MCP wheel and a task-owned bridge give an explicit cancellation lifecycle.

**Disable Career to boot only the framework.** This permits a generic Web UI but does not exercise the product the user is developing.

**Save numbered resume paragraphs when classification fails.** This presents an unclassified import as a successful extraction and prevents meaningful section review. An explicit retry keeps the uploaded file without publishing misleading facts.

**Ignore compilation failures or supply fake provider responses.** This conceals incomplete integration and does not validate the assembled services. Local CRUD runs against real storage; external model operations still require credentials.

## Consequences

Local development can exercise authentication and durable profile operations before external providers are configured. ZIP checkouts use the existing explicit build-version environment variable. The launcher does not provision model credentials. The first recommendation enable prepares the isolated JobFindsMe runtime.

## Testing

The full repository build succeeds with the ZIP version marker. All 43 Career tests pass. HTTP checks against the assembled profile verify rejected unauthenticated access, rejected invalid login, session login, state retrieval, and profile fact creation, confirmation, and deletion. A headless Chrome check logs in through the page, reaches onboarding, and observes no page script errors.

工作年限按正式工作累计满12个月计1年，不满一年不进位；重叠月份只计一次，实习不计入。推荐搜索显示阶段百分比、当前步骤等待秒数和活动动画；外部搜索没有实时百分比，阶段完成后才推进进度，避免伪造实时进度。

推荐改为单次搜索：状态行左侧按钮点击后禁用并显示呼吸动画，完成或失败后恢复；完成后不再定时搜索。请求不包含已看岗位，完成状态展示找到/新增/重复数量及来源诊断。来源浏览器桥缺失仍会限制覆盖范围，不承诺每轮新增。

BOSS连接入口自动准备固定版本运行环境，调用上游专用Chrome启动器（需本机Chrome或支持的Edge），使用本产品home内独立浏览器档案。浏览器桥仅绑定回环地址，登录态保留本地；用户自行完成扫码/验证。后台有限轮询真实BOSS检索探测，成功后触发一次推荐；连接失败或超时显示可重试状态，服务退出取消探测任务。搜索按钮为48px圆形，文案“搜索”。
