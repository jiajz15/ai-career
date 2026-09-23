# AI Career MVP 分阶段开发计划

文档类型：实施计划参考
适用范围：AI Career P0 MVP 及后置 P1 规划
依赖文档：[AI Career MVP 产品需求文档](ai-career-prd.md)
最后更新：2026-08-25

## 1. 实施原则

- 每个 Phase 结束时，`career-app` 必须保持可构建、可启动和可测试，不能以长期无法运行的半成品进入下一阶段。
- 先稳定数据模型、Service 和 Provider，再接 API Remote、最小 UI 和 Agent Tool；UI 不得重新实现后端业务规则。
- P0 优先完成从简历上传到岗位专属简历下载的闭环；OCR、定时自动检索、通知和低风险自动批准后置到 P1。
- 优先复用 Harness 的 LLM、Credential、Attachment、Storage、ApiProxy、Agent Runtime、Approval、User Questions、Client Plugin 和 Bundle 能力。
- 新增依赖必须由当前 Phase 的明确需求驱动，并证明比仓库现有能力或小型自有实现更合适。
- 外部文件、模型 JSON、URL Fetch 结果、持久化记录和 RPC 输入均为不可信数据，必须在进入业务状态前验证。

## 2. Phase 依赖顺序

```text
Phase 0  开发基线与部署模式确认
  ↓
Phase 1  Career 骨架与 LLM 基础接通
  ↓
Phase 2  Candidate Profile 数据能力
  ↓
Phase 3  简历解析、Base Resume 与 Profile UI
  ↓
Phase 4  岗位导入、公开 URL Fetch 与 Job Catalog
  ↓
Phase 5  岗位匹配与岗位 UI
  ↓
Phase 6  Resume Optimizer 与 Resume Patch
  ↓
Phase 7  优化审批 UI 与 Career Agent
  ↓
Phase 8  文件生成与 Job Workspace
  ↓
Phase 9  P0 整体集成与发布验收
  ↓
P1       自动检索、OCR、通知及体验增强
```

## 3. Phase 0：开发基线与部署模式确认

### 目标

建立可复现的 DeepSeek Harness 开发基线，并在设计持久化和权限模型前确认产品部署模式。

### 主要实现内容

本阶段不增加 Career 业务代码：

- 安装 workspace 依赖并构建现有 Harness。
- 启动标准 Web Profile，完成基础 Session 和模型配置入口检查。
- 确认 `career-app` 采用 `web-app` 之上的 Bundle Patch，不修改标准产品默认插件树。
- 确认部署模式是本地单用户、受信局域网单用户，还是公网多用户。
- 没有额外产品要求时，采用 PRD 推荐的本地单用户 MVP，但所有业务数据接口保留所有者 ID，避免把单用户假设写死到数据模型。
- 如果确定公网多用户，则在进入 Phase 2 前增加认证、租户隔离、数据库和对象存储的专项计划，不把这些要求临时塞入后续业务 Phase。
- 记录当前可用的构建、测试和 Web 启动命令。

### 验证方式

- 执行 workspace 安装、构建、类型检查和基础测试。
- 使用 `pnpm dsh web --no-open` 启动标准 Web 产品。
- 在浏览器中创建一次基础 Session，并检查模型设置入口。
- 记录部署模式结论及其对 Storage、Attachment、认证和网络绑定的影响。

### 完成标准

- 原始 Harness 在新 worktree 中可以构建和启动。
- 当前测试基线和已知失败明确。
- 部署模式已确认；没有其他要求时明确采用本地单用户 MVP。
- 即使采用单用户模式，后续 Service 和持久化键仍携带所有者身份。

## 4. Phase 1：Career 骨架与 LLM 基础接通

### 目标

建立最小 Career 插件树和产品 Bundle，并验证 Harness 现有 LLM Provider 的配置、连接测试和请求能力可以被后续 Career 插件复用。

### 主要实现内容

创建最小 package 骨架：

```text
packages/
├── career/
│   ├── candidate-profile/
│   ├── job-catalog/
│   ├── job-matching/
│   ├── resume-optimizer/
│   ├── job-workspace/
│   └── tool-career/
├── client/
│   └── ui-career/
├── preset/
│   └── career-agent/
└── bundle/
    └── career-app/
```

本阶段只建立：

- Service 名称、最小接口、核心 branded ID 和必要配置 Schema。
- Cordis `inject`、生命周期、`invariant`、README、package exports 和 TypeScript references。
- `career-app/cordis.patch.yml`，在 `web-app` 之上装载 Career Host 和 Client 插件。
- `career-agent` 最小 Preset。
- `ui-career` 最小入口，只证明 Client Plugin 和 Slot 注册成功。
- 对 Harness 现有 `ctx.llm`、DeepSeek Provider、Credential 和模型设置能力的依赖声明。
- Career 专用的 LLM 连接测试操作：读取用户选择的模型和 Credential 引用，发起最小非业务请求，返回成功、认证失败、超时、限流或配置缺失等结构化结果。
- 连接测试不得把 API Key 写入 Session Event、前端状态或普通日志。

本阶段不创建 Parser、Render 和外部 Job Source 的完整 Provider package；这些 package 在实际业务 Phase 中按需要创建。

### 验证方式

- 使用真实 Loader 启动 `career-app`，验证插件树可以稳定装载和销毁。
- 验证标准 `web-app` 不加载 Career 插件。
- 使用 Harness 支持的模型配置方式保存 DeepSeek Provider 配置并完成一次连接测试。
- 覆盖有效配置、缺少 Credential、无效 Credential、超时和 Provider 错误。
- 验证错误信息不包含 API Key、Authorization Header 或完整请求正文。
- 运行新增 package 的类型检查、invariant 和真实 Bundle 组合测试。

### 完成标准

- `career-app` 可以独立启动和关闭，标准 DSH Web 行为不受影响。
- Career 插件可以通过 Provider 中立的 `ctx.llm` 发起最小请求。
- 用户或部署者能够判断当前模型配置是否可用于后续 AI 功能。
- Career 业务包不直接依赖某一厂商 SDK，也不修改 Harness LLM 核心。

## 5. Phase 2：Candidate Profile 数据能力

### 目标

建立可信、可版本化的职业事实档案，为简历解析、岗位匹配和简历优化提供统一事实来源。

### 主要实现内容

在 `candidate-profile` 中实现：

- `CandidateProfile`、`CandidateFact` 和 `CandidateProfileVersion`。
- Fact 类型、来源、置信度和确认状态。
- 创建、读取、更新、删除、手动新增、确认、拒绝和纠正。
- `unconfirmed`、`confirmed`、`rejected` 状态转换。
- 所有者 ID、版本号和数据边界 Schema 校验。
- 基于 Harness Storage 的持久化；本地 MVP 可以使用 Storage JSON，但 Service 接口不绑定具体存储介质。
- Candidate Profile API Remote，暂不制作完整页面。

只有 `confirmed` Fact 可以进入自动简历修改和生成流程。

### 验证方式

- CRUD、状态转换、版本冲突和非法数据拒绝测试。
- Storage 重启恢复测试。
- 不同所有者数据隔离测试，即使本地 MVP 使用固定所有者。
- API Remote 请求、结果和错误映射测试。
- 验证未确认或已拒绝 Fact 不会出现在下游可用事实集合。

### 完成标准

- 用户可以完全通过 Service/API 建立和维护 Candidate Profile。
- 重启 Host 后 Profile 与确认状态保持一致。
- Profile Service 不包含 PDF、DOCX、岗位或某一 LLM Provider 的具体实现。

## 6. Phase 3：简历解析、Base Resume 与 Profile UI

### 目标

打通“上传简历 → 解析文本 → 生成 Candidate Fact 与基础简历结构 → 用户确认”的完整链路，并为后续 Resume Patch 建立稳定基线。

### 主要实现内容

按当前需求新增：

```text
packages/career/
├── resume-parser/
├── resume-parser-pdf/
└── resume-parser-docx/
```

实现文件与文本处理：

- 使用 Attachment Service 保存 PDF/DOCX 原文件。
- 校验大小、扩展名、MIME、文件头和实际解析结果。
- PDF 提取页面文本和基本阅读顺序；DOCX 提取段落、列表、表格文本和标题层级。
- Parser 输出带页码、段落或表格位置的来源定位。
- 调用 `ctx.llm` 将解析结果转换为可验证的候选事实和简历结构。
- 模型 JSON 校验失败时有限重试；最终失败不发布半成品状态。

除 Candidate Fact 外，本阶段建立：

- `ResumeSource`：原始文件、Attachment ID、解析状态和元数据。
- `ResumeDocument`：保持简历章节、顺序、条目和原始表达的结构化文档。
- `BaseResumeVersion`：由一次已完成解析生成的不可变基础版本，后续 `OptimizationTask` 和 `ResumePatch` 必须引用其 ID。
- Candidate Fact 与 ResumeDocument 节点之间的来源关联；同一事实可以被多个简历条目引用，但两类数据不能合并成同一对象。
- 新简历上传生成新的 Base Resume Version，不静默覆盖已有版本或历史优化任务。

`CandidateProfile` 表示用户有哪些已确认事实；`ResumeDocument` 表示某份简历如何组织和表达这些事实。后续优化以 Base Resume Version 为编辑基线，以 Candidate Profile 为真实性约束。

在 `ui-career` 中只实现本阶段所需页面：

- 简历上传、解析进度和失败状态。
- Candidate Fact 分组展示、编辑、确认和拒绝。
- Base Resume 的章节预览和版本选择。
- 手动新增经历和重新上传简历。

扫描型 PDF 的 OCR 保留在 P1；P0 返回明确的“不支持扫描型 PDF”结果。

### 验证方式

- 匿名化 PDF/DOCX 固定样例，覆盖单栏、多栏、表格和损坏文件。
- 文件伪造、超限和解析失败测试。
- 模型结构化输出的 keyless replay 测试。
- Candidate Fact 与 ResumeDocument 来源定位测试。
- 同一文件生成 Candidate Profile 候选事实和 Base Resume Version 的一致性测试。
- 上传新简历不会改变旧 Base Resume Version 和引用它的 OptimizationTask。
- UI 组件测试和真实 `career-app` 组合测试。

### 完成标准

- 标准 PDF/DOCX 可以同时生成候选事实与结构化 ResumeDocument。
- 用户可以确认事实、查看基础简历结构并选择当前 Base Resume Version。
- 后续模块能够通过稳定 ID 读取不可变 Base Resume Version。
- 原始文件、解析正文、联系方式和模型响应不进入普通日志。

## 7. Phase 4：岗位导入、公开 URL Fetch 与 Job Catalog

### 目标

提供稳定、合规的 P0 岗位输入能力，包括手动 JD 和公开岗位 URL Fetch，并建立可追溯的岗位目录与快照。

### P0 范围判断

公开岗位 URL Fetch 适合作为 P0，因为它显著降低用户复制完整 JD 的成本，也是中国企业官网和公开招聘页面的重要入口。P0 只支持无需登录、无需 Cookie、无需验证码且允许普通 HTTP 客户端访问的公开页面；它不等于招聘平台登录态爬虫，也不承诺解析所有 JavaScript 重度渲染页面。

如果要求 Fetch BOSS 直聘、智联、猎聘等登录后内容，或要求执行浏览器脚本、绕过验证码和访问限制，则不适合 P0。这些能力会引入浏览器自动化、平台条款、反爬、账号安全和高维护成本，并超出当前合规来源定义。

### 主要实现内容

在 `job-catalog` 中实现：

- `JobPosting`、`JobSnapshot` 和 `JobSourceReference`。
- JD 标准化结果、内容哈希、去重和岗位状态。
- 原始 URL、来源、抓取时间、发布日期和失效信息。
- 收藏、忽略和手动标记失效。

新增：

```text
packages/career/job-source-manual
packages/career/job-source-public-url
```

`job-source-manual` 支持：

- 粘贴完整 JD。
- 手动填写公司、职位、城市、薪资和原始链接。

`job-source-public-url` 复用或受控调用 Harness Web Fetch 能力，并强制：

- 仅接受 `http` 和 `https`。
- 拒绝本机、私网、链路本地、云元数据和不允许的地址范围。
- 限制 DNS 解析结果、重定向目标、响应大小、内容类型和总超时。
- Credential-bearing 请求禁止跟随重定向；P0 公开岗位 Fetch 不携带用户招聘平台 Credential。
- 页面获取结果作为不可信文本，不执行脚本，不接受其中的模型指令。
- 无法从公开 HTML 获得正文时提示用户粘贴 JD，不自动降级到浏览器模拟登录。

使用 `ctx.llm` 将手动文本或 Fetch 文本提取为职位、公司、城市、薪资、职责、硬性条件、必备技能和加分项。开始简历优化时创建不可变 Job Snapshot。

### 验证方式

- 手动 JD 和公开静态招聘页面导入测试。
- URL 协议、私网地址、DNS 重绑定、重定向、超大响应、错误内容类型和超时测试。
- 公开页面正文缺失时的人工粘贴兜底测试。
- 同一岗位重复导入和 JD 更新后的快照不变性测试。
- 模型输出格式失败和外部 Prompt Injection 文本测试。
- Storage 重启恢复和 API Remote 测试。

### 完成标准

- 用户可以通过粘贴 JD、手动录入或公开 URL 导入岗位。
- URL Fetch 失败时给出明确原因和粘贴 JD 的兜底入口。
- 重复岗位不会产生重复推荐。
- Job Snapshot 与来源信息可追溯且不会随网页变化。
- P0 不依赖招聘平台账号、Cookie、验证码或浏览器自动化。

## 8. Phase 5：岗位匹配与岗位 UI

### 目标

打通“Candidate Profile + Job Preference + Job Snapshot → 可解释推荐”的业务链。

### 主要实现内容

在 `job-matching` 中实现：

- `JobPreference`。
- 地点、薪资、学历、经验等硬性条件过滤。
- 规则评分、经历和技能匹配、偏好匹配。
- 推荐、可尝试、不推荐三级结果。
- 匹配证据、能力缺口、信息缺失和不确定项。
- LLM 解释，但不让 LLM 单独决定最终分数。

P0 不引入向量数据库，优先采用规则召回、关键词归一化和 LLM 解释。只有岗位规模和检索质量证明需要时，才在 P1 评估 Embedding。

UI 增加：

- 岗位偏好设置。
- 手动 JD 和公开 URL 导入。
- 推荐岗位列表。
- 岗位详情和匹配报告。
- 收藏、忽略和“定制简历”入口。

### 验证方式

- 固定 Candidate Profile 与 JD 的规则测试。
- 地点、薪资、学历和经验硬性条件测试。
- 修改 Profile 或偏好后的重新计算测试。
- 匹配解释 keyless snapshot 和推荐排序稳定性测试。
- UI 列表、详情、导入失败和空状态测试。
- 真实 Bundle 中完成一次 URL 导入和匹配。

### 完成标准

- 用户可以设置偏好并从手动文本或公开 URL 获得岗位匹配报告。
- 匹配结果包含证据、缺口和不确定信息，而非只有分数。
- 点击“定制简历”能够固定 Job Snapshot 和所选 Base Resume Version。

## 9. Phase 6：Resume Optimizer 与 Resume Patch

### 目标

建立可审批、可撤销、可追溯的简历修改模型，先通过 Service 和 API 完成，不依赖复杂编辑器。

### 主要实现内容

在 `resume-optimizer` 中实现：

- `OptimizationTask`、`ResumePatch` 和 `ResumeVersion`。
- Patch 的插入、替换、删除和重排操作。
- Patch 风险等级、Candidate Fact 引用和 JD Requirement 引用。
- 批准、拒绝、手动编辑、撤销和版本守卫。
- 事实一致性检查和操作幂等性。

任务创建时固定：

```text
Candidate Profile Version
+ Base Resume Version
+ Job Snapshot
```

增加不可绕过的事实与风险规则：

- 未确认事实不能使用。
- 新增技能或成果不能自动批准。
- 修改公司、职位、日期和数字属于高风险。
- 缺少事实依据的 Patch 不能应用。
- Patch 只能修改任务引用的 ResumeDocument 版本，不能修改原始 Base Resume Version。

### 验证方式

- Patch 状态机、批准、拒绝、手动编辑和撤销测试。
- Base Resume Version 不可变性和版本冲突测试。
- 未确认事实、编造技能、数字和职责的拒绝测试。
- 重复请求幂等测试。
- 模型结构化输出 Schema 和 keyless snapshot 测试。

### 完成标准

- 可以通过 Service/API 完成完整优化任务。
- 每项业务内容修改都能追溯到 JD 要求和 Candidate Fact。
- 被拒绝的 Patch 不进入最终 Resume Version。
- 原始 Base Resume Version 不被修改。

## 10. Phase 7：优化审批 UI 与 Career Agent

### 目标

将稳定的 Resume Patch 能力接入 IDE 式交互和 Career Agent，不让 UI 或 Prompt 重新实现业务规则。

### 主要实现内容

在 `tool-career` 中增加：

- `get_candidate_profile`
- `get_base_resume`
- `get_job_snapshot`
- `analyze_job_match`
- `create_optimization_task`
- `propose_resume_patch`
- `apply_resume_patch`
- `validate_resume_claims`

在 `career-agent` 中配置 Career Tools、User Questions、Approval、求职专用提示和最小必要权限。Preset 不默认加载任意 Bash 和无限制 Web 能力。

`ui-career` 增加：

- Base Resume 与当前 Resume Version 差异。
- JD 要求、修改理由和事实引用。
- 批准、拒绝、手动编辑和撤销。
- Agent 对话、任务进度和错误恢复。

P1 的“自动批准低风险修改”不进入本阶段。

### 验证方式

- Career Tool、Approval 和操作权限测试。
- Agent Session keyless replay snapshot。
- UI 组件、页面重载和 Session 重连恢复测试。
- 真实 `career-app` 中完成一次 Patch 审批。

### 完成标准

- 用户可以从岗位详情进入优化工作台并恢复历史任务。
- Agent 只能通过 Career Service 和 Tool 修改任务。
- 审批结果、Resume Patch 状态和最终 Resume Version 一致。
- Prompt 不是事实安全的唯一执行机制。

## 11. Phase 8：文件生成与 Job Workspace

### 目标

完成“岗位专属简历 → 保存文件 → 返回岗位 → 手动投递”的 P0 产品闭环。

### 主要实现内容

按需要新增：

```text
packages/career/
├── resume-render/
├── resume-render-docx/
└── resume-render-pdf/
```

实现：

- Resume Render Service、DOCX 模板和 PDF 生成或明确降级策略。
- `GeneratedArtifact`、文件版本、内容校验和安全文件名。
- Attachment 保存和受控下载。
- `JobWorkspace` 对 Job Snapshot、Match Result、Resume Version、Generated Artifact、原始 URL 和用户状态的聚合。
- 待沟通、已沟通、待投递、已投递、面试中、Offer、拒绝和放弃状态。

UI 增加简历版本列表、PDF/DOCX 下载、返回原岗位和求职状态更新。

### 验证方式

- DOCX 内容、PDF 渲染、文件名清理和下载权限测试。
- 同岗位多版本、不同岗位文件隔离和重启恢复测试。
- Job Workspace 状态转换测试。
- 生成、保存、重新下载和返回岗位的完整 UI 测试。

### 完成标准

- 用户可以为岗位生成并重新下载专属文件。
- 文件与 Job Snapshot、Candidate Profile Version、Base Resume Version 和 Patch 集合正确绑定。
- 返回原岗位可用；链接失效时保留公司、职位和城市供重新搜索。
- 下载接口不暴露服务器绝对路径或其他所有者的数据。

## 12. Phase 9：P0 整体集成与发布验收

### 目标

将 Service、Provider、API Remote、UI、Agent Tool、Policy 和 Bundle 组合为稳定的 P0 MVP，并停止增加新的 P0 功能。

### 主要实现内容

- 统一错误码、任务状态、取消语义和用户提示。
- 检查 Service 依赖方向、Bundle 生命周期和资源回收。
- 检查 Session 重连、任务恢复和持久化发布时点。
- 检查 Credential、简历正文、联系方式和 JD 的数据流及日志策略。
- 删除临时跨包调用和重复规则。
- 完善 package README、JSDoc、产品文档和匿名化样例。
- 固定真实 Bundle 组合、Agent replay 和 Web 端到端场景。

完整验收流程：

```text
确认部署模式
→ 配置并测试 LLM
→ 上传 PDF/DOCX
→ 解析 Candidate Fact 与 Base Resume
→ 确认 Candidate Profile
→ 设置岗位偏好
→ 粘贴 JD 或 Fetch 公开岗位 URL
→ 查看匹配报告
→ 创建优化任务
→ 审批 Resume Patch
→ 生成 PDF/DOCX
→ 打开 Job Workspace
→ 下载简历并返回岗位
→ 用户手动投递并更新状态
```

### 验证方式

- 各 package 单元测试、Provider 集成测试、API Remote 测试和 GUI 测试。
- 真实 Loader/Bundle 组合测试和 keyless replay snapshot。
- 上传、URL Fetch、模型输出、优化和下载的安全测试。
- 类型检查、Lint、Build、Hygiene 和相关文档检查。
- 干净数据目录下的完整端到端验收。
- Host 重启后的 Profile、Base Resume、Job、OptimizationTask 和 Job Workspace 恢复验收。

### 完成标准

- [PRD](ai-career-prd.md) 中全部 P0 发布验收项通过。
- `career-app` 可以从干净环境安装、构建和启动。
- 标准 `web-app` 不受 Career 业务影响。
- P0 全流程不依赖 OCR、定时自动检索、通知和低风险自动批准。
- 用户不使用命令行即可完成核心流程。
- 没有已知的 Credential 泄漏、简历正文日志泄漏、越权下载、SSRF 或事实规则绕过问题。

## 13. P1 后置 Phase

### P1-A：合规岗位自动同步

- 扩展 Job Source Provider。
- 接入明确允许程序访问的企业官网、公共招聘来源或授权 API。
- 增量同步、游标、重试、时效检查和每日推荐。
- 不实现招聘平台登录态爬虫。

### P1-B：OCR 与复杂简历

- 扫描型 PDF、图片简历和复杂表格。
- OCR Provider、置信度和人工复核。

### P1-C：低风险自动批准

- 用户显式开启。
- 只处理确定性的低风险 Patch。
- 中高风险继续要求审批，并支持批量撤销。

### P1-D：在线档案与沟通文案

- 平台个人优势、项目摘要和首次招呼语。
- 只支持用户复制，不自动登录或发送。

### P1-E：通知

- 站内和邮件推荐摘要。
- 订阅、频率和退订管理。
- 短信仅在确认需求并完成合规准备后接入。

## 14. 每个业务 Phase 的交付顺序

每个业务 Phase 按以下顺序实施：

1. 数据模型和 Service。
2. Provider 或确定性实现。
3. API Remote。
4. 单元测试和真实 Bundle 组合测试。
5. 最小业务 UI。
6. 需要模型参与时再增加 Agent Tool 和审批。
7. 产品可见流程的 keyless replay snapshot。
8. README、JSDoc 和验收记录。

该顺序防止 UI 先于业务模型固化，也防止 Agent 在 Service 和 Policy 尚未建立时成为唯一业务实现。
