# 贡献指南

欢迎通过 GitHub Issues 反馈 AI Career Copilot 的使用问题、提出功能建议或讨论改动。职业档案提取、岗位匹配、简历导出和本地启动流程都可以作为反馈主题。

## 反馈问题

请说明你的操作系统、Node.js 版本、复现步骤，以及预期和实际结果。反馈岗位匹配问题时，可以提供脱敏后的职位要求、求职偏好和相关档案字段。反馈简历解析问题时，优先使用能复现问题的虚构简历。分享日志或截图前，请移除姓名、联系方式、API Key、访问码和招聘平台登录信息。

## 开发与验证

按 [README](README.md) 启动应用。Career 业务代码位于 `packages/career/`，开发说明见 [Career 开发指南](packages/career/README.md)。

```bash
pnpm exec vitest run packages/career
```

提交 PR 时，请说明改动解决的问题、影响的使用流程和验证结果。界面改动可以附上脱敏截图。涉及模型或招聘来源时，请注明验证使用的是本地模拟服务还是真实连接。
