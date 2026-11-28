# AI Career Copilot

Career Copilot composes candidate profiles, resume parsing, job catalogs, matching, resume optimization, and a browser portal over DeepSeek Harness. Unfinished integrations can remain disabled while the local services run.

## Local development

From the repository root, install dependencies and build before starting the application:

```sh
pnpm install
pnpm run build
pnpm run dev:career
```

For a ZIP checkout without Git metadata, build with an explicit local version marker:

```sh
DSH_CLIENT_COMMIT_HASH=0000000 pnpm run build
```

Open <http://127.0.0.1:3080/career>. The default local username is `career`, and its access code is `career-local`; set `CAREER_ACCESS_CODE` before starting to choose another access code. The launcher accepts Web app flags, for example `pnpm run dev:career --port 3081`.

The launcher initializes a `career` profile containing the base, Web app, and Career app bundles. Its default data directory is `.dsh-build/career-local` under the repository, including credentials, settings, and durable domain records. Set `DSH_HOME` to select another directory. Existing profile manifests and patches are preserved. These local files are ignored by Git.

Enter the provider route, exact model ID, API key, and OpenAI-compatible Base URL manually in the portal to test model-dependent features. A custom route such as `aliyun` does not need a built-in model catalog entry. The official `deepseek-official` route can use its default endpoint; other routes require a Base URL. Saved endpoint and model settings are returned to the form, while API keys are never returned. Login, profile fact editing, and state retrieval work without an API key. Parsing resume files and calling a model are separate operations; resume intake and generated job analysis require a configured model.

## Editing job preferences

The onboarding salary field and job preference dialog describe `minimumSalary` as the acceptable minimum monthly salary in yuan; leaving it blank removes this limit. The job recommendation page exposes a `修改偏好` button opening a modal with the current role, cities, minimum salary, recruitment types, exclusions, education, and experience settings. Cancelling discards the draft; saving submits the complete preference and recalculates matching. When the recommender is active, its old task is stopped before searching with the new settings. Older preference callers that omit recruitment types or exclusions preserve those saved fields.

## Resume classification

Resume intake separates explicitly supported identity, contact, summary, education, employment, project, skill, language, award, and certification facts before storing them. A source block may contribute facts to several sections. The portal groups identity/contact/summary under basic information, language under skills, and awards/certifications/unclassified facts under other; the same mapping controls tab counts, filtering, and initial confirmation groups.

Invalid extraction output gets one correction attempt. Empty output, numbered paragraph fallback labels, and source references to nonexistent blocks are rejected. A failed correction reports an extraction error before creating profile facts or a base resume version; it does not store raw paragraphs as successful facts. The uploaded file remains available for retry. Existing saved facts are not automatically reclassified.

The intake plugin's `maxOutputTokens` controls the extraction response limit (default 8192). This is separate from the configured input byte limit and timeout.

## Automatic job recommendations

On the job recommendation page, enable the recommendation switch after confirming profile facts and saving a target role in job preferences. The backend checks its runtime, automatically installs missing components, connects to JobFindsMe MCP, and searches immediately. It imports a sectioned local text snapshot containing only confirmed profile facts (with standalone education, work, and project headings required by the MCP parser), passes the saved preferences, imports deduplicated jobs, and analyzes them against the latest base resume when one exists. Search and installation progress is visible on the page.

While enabled, the backend repeats a completed search after `recommendationIntervalMs` (default 15 minutes). The interval runs after completion, so searches do not overlap. Repeated enable requests share the active task. Closing the browser does not disable a running backend task. Disable the switch to cancel installation or search, disconnect the managed MCP process, and stop future runs; imported jobs remain. A backend restart starts with recommendations off. When recommendations are off, saving preferences does not initiate external searches. While enabled, saving preferences stops the old task and starts a new run using the saved conditions.

The first enable installs pinned uv 0.8.22 from its official PyPI wheel and a managed Python 3.12 environment, then installs the bundled, checksum-verified JobFindsMe 0.12.4 MCP wheel. No existing system Python or hand-written MCP configuration is required. The installation and JobFindsMe database live under `$DSH_HOME/jobfindsme`. Automatic download targets cover macOS and glibc Linux on arm64/x64, and Windows x64; network access to PyPI and Python distribution downloads is required, as is the system `curl` command. Installation errors are shown and the switch can be enabled again to retry. An explicit `JOBFINDSME_PYTHON` may select a preinstalled matching MCP runtime.

The static `jobfindsme-mcp` bundle row stays disabled: the portal owns the dynamic connection so stopping recommendations can terminate an in-flight synchronous upstream search. Do not separately enable that static row. Upstream desktop releases are incompatible with this pinned MCP contract. The redistribution source, checksum, and license are recorded in [the runtime artifact directory](career-portal/runtime/README.md).

Recruiting sources may be unavailable, rate-limited, require login, or return no jobs. Automatic installation does not supply recruitment-site credentials or bypass verification. BOSS browser access may require a supported local browser and user login; other available sources can still be used. Model-based job analysis additionally requires the model credentials configured in the portal.

## Job matching scores

Matching uses only confirmed profile facts. Hard prerequisites are evaluated before the weighted score: recruitment type, explicitly excluded conditions, location, salary below the user's minimum, required education, and major formal-experience gaps. A gap of at least three years caps the score at 19; other hard conflicts cap it at 39. A smaller experience gap or missing essential JD/profile information caps the score at 69 and is marked for verification. Preferred experience and unknown fields do not become hard rejections.

The default weighted score combines skills (40%), job preferences (40%), and experience (20%). Job preferences include target role/skills, location, salary, recruitment type, and exclusion conditions. The matching plugin exposes weight and cap fields in its `Config` for deployment tuning. Positive skill matches cannot override a hard prerequisite failure.

Candidate work duration uses explicit confirmed work-year statements or merged employment month ranges; internships, project spans, age, and education dates are excluded. Overlapping employment intervals count once. An explicitly confirmed graduate identity can establish zero formal years when no formal employment evidence exists. No experience estimate is invented when evidence is missing. JD ranges use their lower bound; preferred clauses are soft conditions. Degree preferences and missing degree evidence are distinguished from an explicitly lower confirmed degree.

JobFindsMe imports retrieve full cached job details when available, retaining experience and recruitment metadata in the normalized JD. Existing saved analyses are rescored using current rules on read, so stored old scores cannot bypass new prerequisites. Cards show numeric scores, the primary conflict or missing-information reason, and sort by score; the visual bars reflect score bands rather than a fixed three-level icon.

## Verification

`pnpm exec vitest run packages/career` runs the Career service tests. After building, `node --test packages/career/career-portal/tests/manual-model.integration.mjs` boots an isolated real profile and a local mock upstream to verify manual model routing, persisted configuration readback, and credential redaction. `node --test packages/career/career-portal/tests/recommendations.integration.mjs` boots a real isolated profile against an external MCP fixture and checks confirmed-profile transfer, job import, duplicate enable requests, and cancellation of an in-flight search. This fixture test currently runs on macOS/Linux. Local HTTP integration checks also cover authentication and profile operations.

## Known Limitations and Deferred Work

Model-backed resume intake, job analysis, and connection tests need a user-supplied API key. External job discovery automatically prepares its MCP runtime on first enable and still depends on source availability. Passing the build and local service checks does not establish that these external integrations are operational.

工作年限按正式工作累计满12个月计1年，不满一年不进位；重叠月份只计一次，实习不计入。推荐搜索显示阶段百分比、当前步骤等待秒数和活动动画；外部搜索没有实时百分比，阶段完成后才推进进度，避免伪造实时进度。

推荐改为单次搜索：状态行左侧按钮点击后禁用并显示呼吸动画，完成或失败后恢复；完成后不再定时搜索。请求不包含已看岗位，完成状态展示找到/新增/重复数量及来源诊断。来源浏览器桥缺失仍会限制覆盖范围，不承诺每轮新增。

BOSS连接入口自动准备固定版本运行环境，调用上游专用Chrome启动器（需本机Chrome或支持的Edge），使用本产品home内独立浏览器档案。浏览器桥仅绑定回环地址，登录态保留本地；用户自行完成扫码/验证。后台有限轮询真实BOSS检索探测，成功后触发一次推荐；连接失败或超时显示可重试状态，服务退出取消探测任务。搜索按钮为48px圆形，文案“搜索”。

### 简历优化工作台

采用参考设计的双栏布局：左侧为真实基础简历及已批准修改的实时预览，右侧为JD修改建议和任务引用的已确认事实。可直接选择岗位/基础简历新建任务，并用当前选定模型生成建议；生成失败保留任务并允许重试。每次新建冻结当前档案与岗位快照，已有任务从顶部切换。

批准更新预览，拒绝保留原文，撤销恢复待审批，手动编辑保存后仍需批准。审批操作即时持久化，保存草稿记录任务版本。所有建议处理后可生成DOCX并下载；已导出后撤销会重新开放任务，旧文件及旧版本保持不变。没有任务时显示选择入口，不显示示例简历。
