# Santa Studio

Santa Studio 是一个独立运行的圣诞图片和视频工具站。生产使用 Cloudflare Workers 和 D1，本地也提供独立的 Node.js 服务。

## 启动

需要 Node.js 22 或更新版本。进入本项目目录后运行：

```bash
npm ci
PORT=4187 npm start
```

在浏览器打开 [本地站点](http://127.0.0.1:4187/)。未指定端口时默认使用 4173。默认绑定到本机 127.0.0.1。源码位于 [public](public/) 和 [server.mjs](server.mjs)。

## 部署到 rapvideo.tech

[Worker 配置](wrangler.jsonc) 把 `public/` 和 `/api/*` 部署到同一个 `santa-studio` Worker。子页面刷新时回退到 `index.html`，API 由 [Worker 后端](worker/api.mjs) 处理。Cloudflare 上的 `santa-studio-db` 通过 `DB` 绑定保存会话、Google 账号关联、订单、额度和生成请求状态。

1. 在仓库根目录运行 `npm ci`。使用拥有该 Worker 发布权限与 D1 权限的 Cloudflare 账户。
2. 运行测试并应用 [D1 迁移](migrations/)。现有部署使用 `PUBLIC_ORIGIN=https://rapvideo.tech` 和 `STUDIO_MODE=production`。

   ```bash
   npm test
   npx --yes wrangler@4.171.0 --version
   STUDIO_WORKER_SMOKE=1 node --test tests/worker-smoke.test.mjs
   npx --yes wrangler@4.171.0 d1 migrations apply santa-studio-db --remote
   npx --yes wrangler@4.171.0 deploy
   ```

3. 在 Cloudflare 的 Worker 设置中配置服务凭据。把 Google OAuth Client Secret、图像、视频和支付的密钥设为 Secrets。已有 `rapvideo.tech/*` 路由绑定到此 Worker。
4. 验证 `/ai-christmas-family-photo` 直接打开和刷新返回 HTML，`/api/health` 返回 `{"status":"ok","storage":"d1"}`，`/api/session` 返回当前会话与服务状态。健康检查不创建会话。

生产 Worker 使用 Google 登录，并关闭演示购买。未接入媒体提供方时，照片和视频编辑器可在浏览器生成标记为演示的结果。Worker 只接收演示生成所需的设置和用量信息。真实图像生成请求最多 24 MiB，浏览器会在多图超出限制时缩小用于上传的副本。原始照片不会写入 D1。

生产 Worker 无法通过结账发放演示照片额度时，浏览器的带水印照片预览可重复使用。API 通过 `session.capabilities.repeatPhotoPreview` 报告可用性，`session.freeAvailable` 仍表示一次性试用是否可用。

独立运行的 Node 服务与 [Dockerfile](Dockerfile) 仍可用于本地或单实例部署。它使用挂载在 `/app/.data` 的状态文件，与 Cloudflare D1 是两个独立环境。

## 本地演示

- 首页提供 42 个独立模板以及 JPG、PNG、WebP 上传校验。每文件最大 10 MB，人数模板决定可上传的数量。编辑器包含 2K 输出、预览、比例、下载和失败重试。
- 从工具菜单可打开头像、家庭照、添加圣诞老人、视频、情侣照、贺卡、宠物照、毛衣和门铃静态图九个工具。贺卡可调整设计、祝语和签名，再保存为 5 × 7 英寸 PDF。
- 邮箱登录使用可见的本地验证码。验证码有效十分钟，五次输入错误后需要重新获取。没有邮件发送和 Google 登录。
- 演示视频为约 4.5 秒的无声字幕动画。前台标签页能为录制提供稳定帧率。遇到后台标签页或未达到最低时长，可以返回前台重试。图片演示使用浏览器画布对上传原图做合成、节日装饰和调色。
- 套餐使用确认弹窗和测试点数。每个浏览器会话有一张带水印的免费照片；测试购买增加本地余额。勾选 “Simulate one failure” 可验证失败、余额恢复和重试。
- 会话余额和演示订单存于默认忽略的 `.data/state.json`。验证码暂存于运行中的服务。图片和视频演示不依赖外部服务。站点页面、字体回退和样片在本地即可使用。

## 接入自己的服务

在 Cloudflare 中配置下表里的变量和 Secrets。本地 Node 环境可复制 [.env.example](.env.example) 为 `.env` 后重启。每项服务可单独从演示切换为远程适配器，API 密钥保持在服务端。

| 能力 | 配置项 | 适配器契约 |
| --- | --- | --- |
| Google 登录（生产 Worker） | `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | 使用 Web application 类型的 OAuth 客户端。在 Google Cloud 添加回调 `https://rapvideo.tech/api/auth/google/callback`。 |
| 邮箱验证码（独立 Node 或本地 Worker 演示） | `AUTH_EMAIL_ENDPOINT`、`AUTH_EMAIL_API_KEY`、`AUTH_EMAIL_FROM` | 支持 Resend（`https://api.resend.com/emails`）及兼容接口，发送 `{from,to:[email],subject,text}`。发件地址需经邮件服务验证。 |
| 图片 | `IMAGE_ENDPOINT`、`IMAGE_API_KEY`、`IMAGE_MODEL_NAME`、`IMAGE_MODEL_PROVIDER` | 接收 `{kind,tool,template,ratio,description,photos,options,requestId,watermarked,modelName,modelProvider,safetyEnabled:true}`，返回 `{resultUrl,downloadUrl?,modelName,modelProvider}`。`photos` 的元素为 `{name,dataUrl}`。贺卡编辑器需要返回的图像允许浏览器通过 CORS 读取。 |
| 视频 | `VIDEO_ENDPOINT`、`VIDEO_API_KEY`、`VIDEO_MODEL_NAME`、`VIDEO_MODEL_PROVIDER` | 接收同样的结构，`kind` 为 `video`，`options` 包含 `names`、`name`、`message`、`quality`。返回可播放的 `resultUrl`、实际 `modelName`、`modelProvider`，可另提供 `downloadUrl`。 |
| Prompt Sift | `PROMPT_SIFT_MERCHANT_ID`、`PROMPT_SIFT_PRIVATE_KEY` | 使用 Waffo SDK 的正式文本预审。等待复核、异常或不通过均暂停生成，有效的检查编号写入对应生成记录。 |
| 内容审核 | `MODERATION_ENDPOINT`、`MODERATION_API_KEY`、`MODERATION_TIMEOUT_MS` | 输入审核接收 `{stage:"input",resultRef,kind,tool,template,prompt,photos}`，输出审核接收 `{stage:"output",resultRef,kind,modelName,modelProvider,resultUrl,downloadUrl?}`，均返回 `{allowed:boolean,categories?:[],requestId?}`。审核器必须检查传入的媒体和两个结果 URL（如果提供）。 |
| 支付 | `CHECKOUT_ENDPOINT`、`CHECKOUT_API_KEY`、`CHECKOUT_WEBHOOK_SECRET`、`PUBLIC_ORIGIN` | 接收 `{orderId,pack,amountCents,currency,returnUrl,cancelUrl,webhookUrl}`，返回 `{checkoutUrl}`。启用前将 `PUBLIC_ORIGIN` 设为支付适配器能访问的部署域名。 |
 
适配器会收到 `Authorization: Bearer <key>`（配置了对应密钥时）。远程端点应使用 HTTPS，本地开发可使用环回 HTTP。生成服务需在 `PROVIDER_TIMEOUT_MS` 内返回。异步模型任务应在适配器内等待完成或封装为同等接口。供应商返回的媒体由浏览器直接显示与下载。

支付到账后，适配器向 `webhookUrl` 提交 `{orderId,status:"paid",amountCents,currency:"USD"}`。请求头 `X-Studio-Signature` 的值为 `sha256=<hex>`，其中签名是对原始请求体使用 `CHECKOUT_WEBHOOK_SECRET` 计算的 HMAC-SHA256。签名、金额、币种、订单同时匹配后添加额度，重复回调不会重复到账。跳转回站点仅表示返回，到账以回调为准。

## Google 登录

在 Google Cloud 的 Google Auth Platform 配置站点名称和使用人群，创建 **Web application** 类型的 OAuth 客户端。在 Authorized redirect URIs 添加 `https://rapvideo.tech/api/auth/google/callback`。保存后将客户端 ID 配置为 `GOOGLE_CLIENT_ID`，将 Client Secret 保存为 Worker Secret `GOOGLE_CLIENT_SECRET`。Google 应用仍处于测试状态时，需将联调账号加入 Google Cloud 的 Test users。[Google OpenID Connect 文档](https://developers.google.com/identity/openid-connect/openid-connect)

同一个 Google 账号可在不同设备恢复额度、订单和未完成的任务。旧邮箱账户只在 Google 可以确认该邮箱归属、且该余额尚未关联另一账号时自动关联。其余旧账户可通过私密客服工单处理。应用仅请求登录和邮箱所需的权限。

## Waffo Prompt Sift

在 Waffo 后台的 **API & Development → API Keys** 创建 **Production** 密钥。将 Merchant ID 和 RSA 私钥分别配置为 `PROMPT_SIFT_MERCHANT_ID` 和 `PROMPT_SIFT_PRIVATE_KEY`，私钥存为 Worker Secret。先用一条普通节日提示词验证正式接口返回审核结果，再设 `PROMPT_SIFT_ENABLED=true`，让浏览器演示提交的描述和祝语也送审。真实生成在启用前还需要配置参考媒体和输出结果审核。[Waffo 密钥说明](https://docs.waffo.ai/api-reference/authentication#creating-api-keys)

文字通过审核后才能交付结果。拦截、待审、故障或不能确认审核结果时暂停交付。纯模板操作没有用户文字时会记录跳过。把对应生成任务的 `generation_moderation_checks` 记录与 Waffo 返回的审核编号核对，可验证生产接入。[Waffo 内容审核要求](https://docs.waffo.ai/mor/account-reviews/aigc-compliance#moderation-in-place)

## Kie.ai 圣诞肖像

Cloudflare Worker 的家庭照和首页 **Solo Portrait** 可以使用 Google Nano Banana 2（`nano-banana-2`），由 Kie.ai 提供接口。模型使用用户授权上传的参考图和所选模板，输出 2K PNG。生成界面和模型页显示实际模型、厂商和接口服务。独立 Node 服务仍按上面的通用适配器配置。[Kie.ai 模型文档](https://docs.kie.ai/market/google/nanobanana2)

在测试 Worker 中应用全部 D1 迁移，并配置 Google 登录和 Waffo Prompt Sift。用 Secret 存放 `KIE_API_KEY`，设 `KIE_FAMILY_ENABLED=true`，绑定私密 R2 `FAMILY_REVIEW_MEDIA`。`KIE_SOLO_PORTRAIT_ENABLED=true` 同时启用首页 **Solo Portrait**，与家庭照共用真实图片额度。先用项目原创样片验证流程，再在生产环境启用。

`KIE_FAMILY_DIRECT=true` 时，新任务通过 Waffo 文字审核后直接提交生成。成图交由同一 Kie.ai 账号下的 `kie/nsfw-moderation` 严格模式自动检查，通过后才开放给提交者。D1 记录生图和检查任务编号及审核结论。通过的结果保存在私密 R2 桶中，`family-review/` 下的对象适用三天生命周期。参考图仍在人工队列且还未提交给 Kie.ai 的请求，可由提交者在编辑器确认授权后沿用原任务直接生成。保留 `KIE_FAMILY_MANUAL_REVIEW=true` 和 `MODERATION_ADMIN_GOOGLE_SUBS` 即可继续使用审核台处理其余人工任务。[Kie.ai 图片检查](https://docs.kie.ai/market/kie/nsfw-moderation) · [生产照片审核台](https://rapvideo.tech/admin/family-review)

后端保存 Kie.ai 任务编号和审核决定。重复提交使用同一个请求编号，网页查询同一任务直至完成。供应商确认失败时可以发起新任务。供应商未确认是否收到请求时，应用不会自动重复提交，可以通过客服工单核对。运营人员可在 Kie.ai 后台查看任务日志及供应商计费。[Kie.ai 任务状态](https://docs.kie.ai/market/common/get-task-detail)

浏览器通过站点读取自己账户下已通过审核的图片。免费试用通过编辑器预览和下载时加上站点水印。建议用户在站点的结果有效期内下载。Kie.ai 当前说明参考图上传链接有效 24 小时，生成媒体保留 14 天。[参考图上传](https://docs.kie.ai/file-upload-api/quickstart) · [媒体保留](https://docs.kie.ai/1973359m0)

`POST /api/generate` 接收生成请求并返回 JSON。正式单人肖像使用 `tool: "photo"` 和 `template: "solo-portrait"`，以 `photos: [{name, dataUrl}]` 提交一张照片，并传 `confirmedRights: true`。提交后用 `GET /api/generate/{requestId}` 查询。生成或成图检查尚未完成时返回 `202`，成功后返回 `200` 和 `resultUrl`。提交者携带原登录会话访问 `resultUrl` 获取 PNG。兼容的浏览器预览请求可以带 `localPreview: true`、`photos: []` 和 `photoCount`，这类请求只返回 `demo: true` 和 `renderLocation: "browser"` 等元数据，预览由浏览器本地渲染。

## Waffo Pancake 照片套餐

1. 在 Waffo 商户后台切到 **Test Mode**。在 **API & Development → API Keys** 创建测试密钥，将该页的 Merchant ID 和下载的 RSA 私钥保存到服务端 `WAFFO_MERCHANT_ID` 和 `WAFFO_PRIVATE_KEY`。将店铺 `STO_…` 写入 `WAFFO_STORE_ID`，将收银台路径中的店铺名称写入 `WAFFO_STORE_SLUG`。[API 认证](https://docs.waffo.ai/api-reference/authentication)
2. 在 **Products** 创建或核对要销售的一次性测试商品，将各自的 `PROD_…` 写入对应变量。金额为项目套餐的美元税前价格，结账页会按买家所在地显示适用税额。

   | 环境变量 | 套餐 | 美元价格 |
   | --- | --- | ---: |
   | `WAFFO_PRODUCT_PHOTO_1` | 照片 1 次 | 1.99 |
   | `WAFFO_PRODUCT_PHOTO_3` | 照片 3 次 | 4.99 |
   | `WAFFO_PRODUCT_PHOTO_12` | 照片 12 次 | 9.90 |
   | `WAFFO_PRODUCT_VIDEO` | 480p 视频 1 次 | 4.99 |
   | `WAFFO_PRODUCT_VIDEO_HD` | 720p 视频 1 次 | 9.99 |

3. 测试 Worker 使用独立 D1 和已配置的 Google 登录。设 `WAFFO_MODE=test`、`PUBLIC_ORIGIN=https://你的测试域名`，并留空 `CHECKOUT_ENDPOINT`。本地 Node 演示使用单独的 `STUDIO_STATE_FILE`，只支持 Waffo Test Mode。
4. 在目标店铺的 **Settings → Webhooks → Test Mode** 添加 **Raw** Webhook，地址为 `https://你的测试域名/api/payment/waffo/webhook`，订阅 `order.completed`。SDK 按环境选择官方验签公钥。使用 Pancake CLI 转发时，把当前监听会话公钥配置为 `WAFFO_WEBHOOK_PUBLIC_KEY`。[Webhook 配置](https://docs.waffo.ai/guides/webhooks)
5. 登录 Google 后选择套餐，并确认收银台显示 Test Mode。使用 Waffo 测试卡完成付款，点击 **Done** 回到定价页。核对测试额度到账、同一通知重复发送只发放一次，以及离开收银台时额度不变。[测试模式](https://docs.waffo.ai/features/test-mode)

生产发布使用 `WAFFO_MODE=live`、正式 API 凭据和 `ai-christmas-photo-generator-yeieo5s3` 店铺。将三个正式商品 `PROD_4emSGgu3TsrhSCV4XKaOwD`、`PROD_1J00AwrPZV6utFhuHQiraM`、`PROD_4yfLBpN5P5J9YhVXsJZzW8` 分别配置给 1、3、12 张套餐。在 Live Mode 注册 `https://rapvideo.tech/api/payment/waffo/webhook`，订阅 `order.completed`。店铺须通过 Waffo 正式收款审核。[Business Details](https://docs.waffo.ai/settings/business-details)

Worker 为每笔购买创建新的收银台会话，并把站内订单 ID 传给 Waffo。验签后还会匹配环境、店铺、订单、商品、币种和金额。正式额度绑定原 Google 账号，可用于家庭照和 Solo Portrait；测试额度单独统计。用户返回定价页后，订单状态由服务端确认。[Waffo 结账会话](https://docs.waffo.ai/api-reference/endpoints/orders/create-checkout-session)

## 客服与内容审核

用户从页脚的 Contact support 或 Report content 提交工单，使用返回的私密链接查看状态与回复。仅有案件编号无法读取工单。运营人员用有权访问 `santa-studio-db` 的 Cloudflare 账号处理工单。用管理员账号定期查看待处理队列，并通过工单回复当事人。

```bash
node scripts/support-ops.mjs list
node scripts/support-ops.mjs view "$TICKET_ID"
node scripts/support-ops.mjs reply "$TICKET_ID" in_review /path/to/reply.txt
node scripts/support-ops.mjs reply "$TICKET_ID" resolved /path/to/reply.txt
```

先核对举报内容与关联结果。确认违规后，运营人员可以撤下结果在站内的访问、限制相关会话或账户的生成与购买。下面两项会按工单关联的结果定位违规主体，举报者身份不会被当作违规主体。

```bash
node scripts/support-ops.mjs remove-result "$TICKET_ID" 'Reviewed policy violation'
node scripts/support-ops.mjs restrict-result "$TICKET_ID" suspended 'Reviewed policy violation'
```

用户可以从客服页提交申诉。解除限制用 `clear-restriction` 和核实过的钱包 ID。站外已经下载的文件需通过相应渠道处理。管理员通过 `block-term <term> <category>` 和 `unblock-term <term>` 维护关键词。审核日志位于 `generation_moderation_checks`，用 `job_id` 联查对应生成任务，包含审核阶段、决定和审核编号。日志不含原始照片或提示词正文。

经人工确认的严重违规，且适用法律及退款规则允许时，`forfeit-credits <case ID> <wallet ID>` 可作废余额。命令要求关联案件已结案、账户已终止，且明确输入的账户与违规结果一致。

图片和视频目前的生产演示模式由浏览器完成，`/models` 和生成界面披露实际模式。正式上线前，需要在 Worker 中配置真实模型及审核服务，再验证允许、拦截、待复核和审核故障路径。正式模型适配器必须返回本次调用的实际模型名和提供商，站点核对一致后才交付结果。

## 分析与验收

- [原站分析](analysis.md)
- [逐项验收和截图索引](verification/README.md)
- [原创素材说明与提示词](verification/artwork.md)
