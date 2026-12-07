# Santa Studio

Santa Studio 是一个独立运行的圣诞图片和视频工具站。项目使用 Node.js 自带的 HTTP 服务和浏览器原生 API，无需安装 npm 依赖。

## 启动

需要 Node.js 22 或更新版本。进入本项目目录后运行：

```bash
PORT=4187 npm start
```

在浏览器打开 [本地站点](http://127.0.0.1:4187/)。未指定端口时默认使用 4173。默认绑定到本机 127.0.0.1。源码位于 [public](public/) 和 [server.mjs](server.mjs)。

## 本地演示

- 首页提供 42 个独立模板以及 JPG、PNG、WebP 上传校验。每文件最大 10 MB，人数模板决定可上传的数量。编辑器包含 2K 输出、预览、比例、下载和失败重试。
- 从工具菜单可打开头像、家庭照、添加圣诞老人、视频、情侣照、贺卡、宠物照、毛衣和门铃静态图九个工具。贺卡可调整设计、祝语和签名，再保存为 5 × 7 英寸 PDF。
- 邮箱登录使用可见的本地验证码。验证码有效十分钟，五次输入错误后需要重新获取。没有邮件发送和 Google 登录。
- 演示视频为约 4.5 秒的无声字幕动画。前台标签页能为录制提供稳定帧率。遇到后台标签页或未达到最低时长，可以返回前台重试。图片演示使用浏览器画布对上传原图做合成、节日装饰和调色。
- 套餐使用确认弹窗和测试点数。每个浏览器会话有一张带水印的免费照片；测试购买增加本地余额。勾选 “Simulate one failure” 可验证失败、余额恢复和重试。
- 会话余额和演示订单存于默认忽略的 `.data/state.json`。验证码暂存于运行中的服务。图片和视频演示不依赖外部服务。站点页面、字体回退和样片在本地即可使用。

## 接入自己的服务

复制 [.env.example](.env.example) 为 `.env`，填写实际配置后重启。每项服务可单独从演示切换为远程适配器。适配器须提供下表的 JSON 接口，可以由你现有的服务包装模型或支付供应商。浏览器凭据保持在服务端。

| 能力 | 配置项 | 适配器契约 |
| --- | --- | --- |
| 图片 | `IMAGE_ENDPOINT`、`IMAGE_API_KEY` | 接收 `{kind,tool,template,ratio,description,photos,options,requestId,watermarked}`，返回 `{resultUrl,downloadUrl?}`。`photos` 的元素为 `{name,dataUrl}`。贺卡编辑器需要返回的图像允许浏览器通过 CORS 读取。 |
| 视频 | `VIDEO_ENDPOINT`、`VIDEO_API_KEY` | 接收同样的结构，`kind` 为 `video`，`options` 包含 `names`、`name`、`message`、`quality`。返回可播放的 `resultUrl`，可另提供 `downloadUrl`。 |
| 支付 | `CHECKOUT_ENDPOINT`、`CHECKOUT_API_KEY`、`CHECKOUT_WEBHOOK_SECRET`、`PUBLIC_ORIGIN` | 接收 `{orderId,pack,amountCents,currency,returnUrl,cancelUrl,webhookUrl}`，返回 `{checkoutUrl}`。启用前将 `PUBLIC_ORIGIN` 设为支付适配器能访问的部署域名。 |
 
适配器会收到 `Authorization: Bearer <key>`（配置了对应密钥时）。远程端点应使用 HTTPS，本地开发可使用环回 HTTP。生成服务需在 `PROVIDER_TIMEOUT_MS` 内返回。异步模型任务应在适配器内等待完成或封装为同等接口。供应商返回的媒体由浏览器直接显示与下载。

支付到账后，适配器向 `webhookUrl` 提交 `{orderId,status:"paid",amountCents,currency:"USD"}`。请求头 `X-Studio-Signature` 的值为 `sha256=<hex>`，其中签名是对原始请求体使用 `CHECKOUT_WEBHOOK_SECRET` 计算的 HMAC-SHA256。签名、金额、币种、订单同时匹配后添加额度，重复回调不会重复到账。跳转回站点仅表示返回，到账以回调为准。

本项目验证了本地演示以及模拟适配器。实际模型效果、真实付款和对外邮件服务需要自己的集成环境。生产站若需要跨设备账户、私有素材存储或多人持久化，请接入真实的身份和状态服务。

## 分析与验收

- [原站分析](analysis.md)
- [逐项验收和截图索引](verification/README.md)
- [原创素材说明与提示词](verification/artwork.md)
