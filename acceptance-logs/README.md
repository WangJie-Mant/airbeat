# 验收日志目录

把验收台用「测试标签」下载的 `.log` 文件放在这里，再运行：

```bash
npm run audit -- --dir acceptance-logs --b2-stick 1 --b5-stick 1
```

预期文件名：

```text
b2.log  b3.log  b4-light.log  b4-mid.log  b4-heavy.log  b5.log  b6.log
```

`*.log` 被 `.gitignore` 忽略，避免把现场个人日志误提交。模拟器生成的日志会在验收台标记「含模拟敲击 · 仅联调」，**不能**代替真鼓槌验收数据。
