# AI Santa Pic 原站分析

## 证据口径

2026 年 12 月 7 日读取公开页面。这里记录原站导航、表单初始状态、页面说明和可以直接访问的模板链接。实际生成、邮箱发码、登录后页面、Waffo 结账与扣款，以及生成失败后的账户余额变化，需要服务端或已授权的测试环境才能确认。下文把页面声明与已经观察到的控件分开记录。直接访问 `robots.txt` 和 `sitemap.xml` 返回 HTTP 403，因此页面范围以首页导航、页脚和正文可发现的站内链接为准。

## 页面与功能

| 原站页面 | 公开表单和操作 | 页面说明与待确认项 |
| --- | --- | --- |
| [首页、模板与套餐](https://aisantapic.com/) | 首屏导航、工具菜单与节日主题前后对照图。编辑器从选择模板开始，随后上传原图、填写可选细节，再设置比例与生成。七组模板标签为 1 Person、2 People、3 People、4 People、Pets、Add Santa、Ugly Sweater。页面标示 42 种风格，家人与宠物同款出现在两组。默认风格为 Christmas Gift Glam，并有预览区。 | 页面允许 JPG、PNG、WebP，单文件 ≤10 MB，一张合照或按模板上传最多四张。可选细节上限 300 字符。比例为 1:1、3:4、4:3、2:3、3:2、9:16、16:9，默认 3:4，当前主表单固定 2K。页面宣传首页首张免注册、带水印，付费照片免水印。下载控件及水印实际效果需生成验证。 |
| [圣诞头像](https://aisantapic.com/christmas-pfp-maker) | 风格分类包括 All、Solo、Couple、Pets、Family。直接读取现行页面，现有 22 个模板，默认 Classic Santa Hat。上传一张照片，可填写细节，输出固定为 1:1、2K。页面说明有圆形头像裁切预览。 | 较早的搜索快照只显示 11 个模板，保留 2K／3K／4K 分别 3／4／5 credits 的旧版说明。现行结算需要生成实测。 |
| [家庭照片](https://aisantapic.com/ai-christmas-family-photo) | 先选 3 人或 4 人模板，再上传一张匹配合照或 3／4 张个人照，可填写修改说明。表单默认 3:4、2K。 | 照片中可见人数应匹配模板，和上传文件数分别计算。初始公开快照的帮助文本有 `undefined people`，正文明确写的是选中模板对应的 3／4 人。页面显示每张消耗 1 Photo Balance。 |
| [情侣照片](https://aisantapic.com/christmas-couple-photo) | 五种双人款式。上传两人同框的一张照片，或每人一张，修改说明可选。 | 表单要求恰好两个人且没有宠物，默认 3:4、2K 和 1 Photo Balance。部分介绍文字仍使用旧积分口径。 |
| [宠物照片](https://aisantapic.com/christmas-pet-photo) | 六种节日场景，上传一张只包含一只猫或狗的照片。修改说明可选，默认 3:4、2K。 | 页面说明会尽量保留眼睛、毛色和花纹；主体识别与实际保真度需生成验证。 |
| [往照片里添加圣诞老人](https://aisantapic.com/add-santa-to-photo) | 默认编辑器从上传一张原图开始，支持可选修改说明和比例。默认 3:4、2K。首页的具体节日场景通过 `template` 参数到达同一页面。 | 默认由模型为一位圣诞老人寻找合适位置。页面前后对照属于示意图，原图人物、背景、光线的实际保留效果需生成验证。 |
| [门铃监控照片](https://aisantapic.com/add-santa-to-ring-doorbell) | 上传一张门铃或监控截图，可加修改说明，默认 16:9、2K。 | 编辑静态图，页面说明会尽量保留镜头视角、夜景、时间戳和叠层。使用方形或竖版可导致裁切。 |
| [圣诞毛衣](https://aisantapic.com/ugly-christmas-sweater-photo) | Surprise Me 加六款具体设计。上传一张能看到上半身服装的单人照，默认 3:4、2K。 | 页面说明直接以原图为底图改上衣，尽量保留脸、姿势和背景。 |
| [圣诞贺卡](https://aisantapic.com/ai-christmas-card) | 选个人、双人、家庭或宠物模板，上传对应原图，生成贺卡照片。页面说明生成后可选卡片样式、建议祝语或自定义祝语及家庭签名，实时预览。 | 文档说明原图结果可单独下载，卡片可用浏览器打印或保存为单面竖版 5 × 7 英寸 PDF。生成后编辑器与打印效果待验证。 |
| [圣诞老人视频](https://aisantapic.com/santa-video-maker) | 表单收集一或两个人名，用逗号分隔，每名最多 20 字符。可选祝福最多 45 字符。画质选项 480p Standard、720p HD。 | 页面表单分别显示 $4.99／$9.99 与 1 个视频名额，视频余额独立。页面说明生成约 10 秒的 9:16、有英语语音的 MP4，可预览后下载。正文同时保留 60／120 旧积分说明。模型、语音、等候时长和退款待确认。 |
| [登录](https://aisantapic.com/login) | 独立登录页可见电子邮箱和发送验证码按钮。公用页面还包含保留用户输入的登录弹层。 | [隐私政策](https://aisantapic.com/privacy)说明 Google 可选登录和 Resend 事务邮件。验证码发送、验证、会话恢复和重定向待确认。 |
| [隐私](https://aisantapic.com/privacy)、[条款](https://aisantapic.com/terms)、[退款](https://aisantapic.com/refunds)、[DMCA](https://aisantapic.com/dmca)、[内容政策](https://aisantapic.com/content-policy) | 页脚公开链接，另有联系邮箱。 | 原站隐私文本列出 Waffo、Google、Resend 等处理方，退款页说明有扣费而生成失败时会返还额度。上述说明不是钱包或支付实测。 |

### 套餐与版本差异

当前首页显示一次性照片套餐 $1.99／1 张、$4.99／3 张、$9.90／12 张，默认选中 3 张，页面标示有效期 365 天。页面存在针对照片的套餐弹层，视频余额界面单列。访问部分公开页面时能看到旧版积分措辞，例如 2K／3K／4K 分别为 3／4／5 credits，以及 Starter／Family Pack。以各页面现行可见表单记录界面，并在本地产品中保持统一的余额与失败恢复逻辑。原站购买资格、取消或失败返回、订单到账、额度有效期执行方式仍需实测。

### 预选模板深链

- `/add-santa-to-photo?template=` 下发现 `add-santa-auto`、`add-santa-by-tree`、`add-santa-leaving-gifts`、`add-santa-eating-cookies`、`add-santa-at-door`、`photo-with-santa`。门铃模板跳到独立门铃页面。
- `/ai-christmas-family-photo?template=christmas-family-pets` 从主页家人与宠物模板卡片可进入。
- `/ugly-christmas-sweater-photo?template=` 下发现 `ugly-sweater-surprise`、`ugly-sweater-reindeer`、`ugly-sweater-tree`、`ugly-sweater-santa`、`ugly-sweater-snowman`、`ugly-sweater-3d`、`ugly-sweater-gingerbread`。
- 上述链接可公开访问。URL 参数在实际编辑器中的预选状态需要浏览器观测确认。

### REA 实测：登录页、套餐选择和移动端导航

在隔离的 Chromium 会话中通过 REA `capture_browser_scenario` 执行以下步骤。浏览器为每条场景采集最后一帧截图和可访问性树，所有列出的步骤均完成。

| 场景 | REA 证据 | 实际执行和观察 |
| --- | --- | --- |
| 桌面登录，1440 × 1000 | `ev_02b9c99226b57f547a13afd08fac836fe9818fdf4c5ff873f71953a08fe4a7d6` | 打开 `/login`，`see-email-form` 等待邮箱输入框可见。页面展示登录标题、嵌入框、邮箱输入、发送验证码按钮。未输入邮箱或提交。 |
| 桌面套餐，1440 × 1000 | `ev_dadc72dcb30d347ea69f9f17519f81159285d4c40c439565e4ca0c7565f8c4c5` | 打开 `/#pricing`。`see-middle-default` 确认 3 张套餐默认选中，`choose-first-pack` 点选 1 张套餐，`verify-first-selection` 和 `verify-middle-cleared` 确认 1 张套餐选中、3 张套餐取消选中。未点击购买。 |
| 移动端导航，390 × 844 | `ev_25f1037ace6e916aa38f17ae9ae9db910c3879652d0dead567d1adfa9fb16256` | 打开首页，`see-tools` 确认可见，`open-tools` 展开菜单，`verify-tools-open` 确认视频链接可见。可访问性树显示展开后包含九个工具，窄屏顶栏另有 Pricing 和 Sign in。 |

### REA 实测：两种首页视口和模板编辑

| 场景 | REA 证据 | 观察 |
| --- | --- | --- |
| 首页 1440 × 1000 | `ev_888d99bf0364962c3779945615691e028e4e04b8a1fa8efe486a9d3856e17802` | 记录 DOM、可访问性树和截图。桌面编辑器是操作区与持续可见的预览两栏，共享绿色首屏。 |
| 首页 390 × 844 | `ev_c415642973aea123536ffde4abcce7b7bc5b38a34637ee2a13dd140872668ca5` | 记录 DOM、可访问性树和截图。移动端顶栏收起直接工具链接，模板改两栏，预览移到上传与生成控件之后。 |
| 桌面编辑器步骤 | `ev_c5b28274277da76d9f121e26cbc913a5834f4c30f9da9f425a5c2e56582112a7` | 等待编辑器，切换四人标签，选择首个家庭模板，展开高级设置，选择 16:9。该场景里的套餐定位超时，独立套餐场景已完成选中切换。 |

同尺寸首屏对照和本地流程验收见 [验收记录](verification/README.md)。截图对照采用另行控制的滚动起点。图库、标识和部分文字由本地重新制作，局部标题换行、页面高度和原站服务响应仍存在差异。

### 六个工具页的原站首屏基线

在 Chromium 以 1440 × 1000 和 390 × 844 补拍六个工具页，均存于 `verification/reference-<工具>-<视口>.png`。PNG 像素尺寸均已核对。以下坐标为浏览器布局中标题框的 `x, y, 宽, 高`，单位为 CSS 像素。视口以下的标题仍保留其实际位置。

| 工具文件名 | 桌面标题框 | 移动标题框 |
| --- | --- | --- |
| `avatar` | `128, 262, 649, 144` | `18, 170, 354, 76` |
| `santa` | `168, 221, 623, 134` | `36, 646, 318, 81` |
| `couple` | `168, 221, 623, 134` | `36, 663, 318, 81` |
| `pet` | `168, 221, 623, 134` | `36, 612, 318, 81` |
| `sweater` | `168, 221, 623, 134` | `36, 843, 318, 121` |
| `doorbell` | `168, 221, 623, 134` | `36, 1093, 318, 81` |

头像页桌面深绿色首屏从 y=107 延伸到 y=737，三张方形示例图排两张在上、一张在下。头像页移动端首屏从 y=105 延伸到 y=554，三张约 84 × 84 的缩略图横排。其余五个工具共享圆角首屏，桌面主标题从左边开始，示例区在右边。移动端的介绍、按钮和提示在前，示例媒体随后，主标题排在媒体下方。门铃页面额外说明输入必须是静态截图，首张示例图从 y=700 开始。
