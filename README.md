# AI Career Copilot

AI Career Copilot 是一个在本机运行的 AI 求职工作台。你可以导入简历、确认职业档案、按偏好搜索岗位，再针对具体岗位审阅简历改写建议并导出 Word 文档。

## 核心特性

- **职业档案** · 从简历中提取教育、工作、项目和技能等信息，由你确认后用于岗位匹配和简历优化。
- **岗位搜索与匹配** · 按目标岗位、城市、最低月薪、招聘类型和排除条件搜索。匹配结果会指出主要冲突或需要核实的信息。
- **简历优化（未上线）** · 选择岗位和基础简历，生成针对职位描述的改写建议。你可以逐条编辑、批准或拒绝，预览修改效果，再导出 `.docx`。

## 界面预览

截图使用演示数据。

### 配置大模型

接入你常用的模型 API。

![配置大模型界面](docs/career-preview/model-setup.png)

### 职业档案

上传简历，自动提取教育、工作、项目和技能等信息。你可以随时更新自己的职业档案。

![职业档案界面](docs/career-preview/candidate-profile.png)

### 岗位推荐

结合职业档案和求职偏好，按权重为岗位打分并排序并分析。

![岗位推荐界面](docs/career-preview/job-recommendations.png)

### 简历优化工作台（未上线）

根据目标岗位的职位描述和已确认的职业档案生成改写建议，支持导出。

![简历优化工作台界面](docs/career-preview/resume-workspace.png)

## 快速开始

安装 Node.js（`^22.19.0` 或 `>=24.0.0`）和 pnpm，然后在仓库根目录运行：

```bash
pnpm install
pnpm run build
pnpm run dev:career
```

打开 [本地求职工作台](http://127.0.0.1:3080/career)，使用账号 `career` 和默认访问码 `career-local` 登录。可在启动前设置 `CAREER_ACCESS_CODE` 自定义访问码。

如果通过 ZIP 下载源码，构建时使用 `DSH_CLIENT_COMMIT_HASH=0000000 pnpm run build`。

1. 配置模型。AI 简历导入、岗位分析和简历建议需要可用的模型 API 配置。
2. 导入简历，确认提取的档案信息，填写目标岗位和求职偏好。
3. 在岗位推荐页发起搜索。首次使用会联网准备 JobFindsMe MCP 运行环境，部分招聘来源需要登录。
4. 选择岗位和基础简历，审阅改写建议并导出 Word 文档。

本地数据默认保存在 `.dsh-build/career-local`。模型配置、岗位来源和测试命令见 [Career 开发指南](packages/career/README.md)。

## 架构与技术栈

Web 工作台通过 Career Portal 访问职业档案、岗位匹配和简历优化服务。Career 服务以插件形式运行在 DeepSeek Harness 上。岗位搜索通过 JobFindsMe MCP 对接招聘来源，匹配服务使用已确认的档案事实和求职偏好计算分数。简历提取和改写建议由用户在工作台中配置的模型生成，批准后的修改可导出为 Word 文档。

| 层级 | 技术 |
| --- | --- |
| 语言与运行环境 | TypeScript、Node.js |
| 构建与工作区 | pnpm workspace |
| 插件运行时 | DeepSeek Harness、Cordis |
| 外部集成 | OpenAI 兼容模型 API、JobFindsMe MCP |

## 贡献

欢迎反馈问题、提出功能建议和提交改动。请参阅 [贡献指南](CONTRIBUTING.md)。

## 许可证

AI Career Copilot 基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 构建。本仓库按 [MIT License](LICENSE) 分发，并保留上游版权及许可声明。第三方组件的许可信息见 [第三方声明](THIRD_PARTY_NOTICES.md)。
