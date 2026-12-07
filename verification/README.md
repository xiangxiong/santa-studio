# 验收记录

## 同尺寸截图对照

用 Chromium 分别以 1440 × 1000 和 390 × 844 截取原站及本地同一路由。下表是原始尺寸 PNG。桌面和移动端均检查页面导航、标题、布局切换和横向溢出。首页的主要容器横坐标、列宽和首屏元素位置已按参考校准。原创素材及品牌会造成不同像素，部分工具标题换行、内容高度、预览框和底部内容也有差异。

首页桌面编辑器横坐标与宽度分别为 104 和 1232 px，原站距页面顶部 498 px，本地为 497 px。移动端的编辑器均位于 x=12、y=494，宽 366 px。桌面模板卡片均为 204 × 194 px，移动端均为 160 × 170 px。两个版本的移动端结果预览都在操作区之后，首屏之外的垂直距离存在差异。

| 页面 | 桌面原站 | 桌面本地 | 移动原站 | 移动本地 |
| --- | --- | --- | --- | --- |
| 首页 | [原站](reference-home-desktop.png) | [本地](local-home-desktop.png) | [原站](reference-home-mobile.png) | [本地](local-home-mobile.png) |
| 首页编辑器 | [原站](reference-studio-desktop.png) | [本地](local-studio-desktop.png) | [原站](reference-studio-mobile.png) | [本地](local-studio-mobile.png) |
| 圣诞头像 | [原站](reference-avatar-desktop.png) | [本地](local-avatar-desktop.png) | [原站](reference-avatar-mobile.png) | [本地](local-avatar-mobile.png) |
| 家庭照 | [原站](reference-family-desktop.png) | [本地](local-family-desktop.png) | [原站](reference-family-mobile.png) | [本地](local-family-mobile.png) |
| 添加圣诞老人 | [原站](reference-santa-desktop.png) | [本地](local-santa-desktop.png) | [原站](reference-santa-mobile.png) | [本地](local-santa-mobile.png) |
| 圣诞老人视频 | [原站](reference-video-desktop.png) | [本地](local-video-desktop.png) | [原站](reference-video-mobile.png) | [本地](local-video-mobile.png) |
| 情侣照 | [原站](reference-couple-desktop.png) | [本地](local-couple-desktop.png) | [原站](reference-couple-mobile.png) | [本地](local-couple-mobile.png) |
| 贺卡 | [原站](reference-card-desktop.png) | [本地](local-card-desktop.png) | [原站](reference-card-mobile.png) | [本地](local-card-mobile.png) |
| 宠物照 | [原站](reference-pet-desktop.png) | [本地](local-pet-desktop.png) | [原站](reference-pet-mobile.png) | [本地](local-pet-mobile.png) |
| 圣诞毛衣 | [原站](reference-sweater-desktop.png) | [本地](local-sweater-desktop.png) | [原站](reference-sweater-mobile.png) | [本地](local-sweater-mobile.png) |
| 门铃静态图 | [原站](reference-doorbell-desktop.png) | [本地](local-doorbell-desktop.png) | [原站](reference-doorbell-mobile.png) | [本地](local-doorbell-mobile.png) |
| 登录 | [原站](reference-login-desktop.png) | [本地](local-login-desktop.png) | [原站](reference-login-mobile.png) | [本地](local-login-mobile.png) |

## 本地浏览器验收

使用独立浏览器上下文和临时服务状态，每个视口完成以下操作。测试使用项目生成的样片。

| 检查 | 桌面端 | 移动端 |
| --- | --- | --- |
| 无照片阻止生成，拒绝非图片和超 10 MB 文件 | 通过 | 通过 |
| 切换模板组、选择样式、添加和移除文件，设置 16:9 | 通过 | 通过 |
| 免费图片模拟失败，试用恢复，重试后下载有效 PNG 并校验尺寸 | 通过 | 通过 |
| 套餐取消、确认、余额增加，余额不足时提示选购 | 通过 | 通过 |
| 本地邮件验证码流程，错误验证码拒绝、正确登录、刷新保留会话、退出 | 通过 | 通过 |
| 贺卡编辑和下载 PDF，验证单页 360 × 504 pt | 通过 | 通过 |
| 添加圣诞老人、门铃图片下载，付费生成失败退回额度 | 通过 | 通过 |
| 个性化视频失败重试、下载、可解码尺寸与时长 | 通过 | 通过 |
| 工具与政策导航访问，无 JavaScript 页面错误或首页横向溢出 | 通过 | 通过 |

独立的服务端检查覆盖真实图片签名校验、生成去重、余额恢复、模拟上游图像与视频响应、来源校验、支付签名验证和回调去重。真实模型、邮件、供货商支付与原站账户内流程仍需相应环境实测。当前版本的本地生成和支付为演示，视频是无声字幕动画。

[原站分析与 REA 证据编号](../analysis.md) · [可导入的 REA 证据包](rea-evidence.json)
