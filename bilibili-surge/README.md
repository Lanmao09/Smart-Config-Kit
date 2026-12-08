# B 站线程撕裂者 · Surge 试用版

面向 iPhone / iPad 上的官方哔哩哔哩 App。直接在 Surge 中加载，无需安装第三方 B 站客户端或部署后端。要求支持 `$httpClient` 二进制响应以及关闭自动重定向的 Surge 版本，Surge iOS 5.9.0 或更新版本。

## 安装

1. 在 Surge 打开「模块 → + → 从 URL 安装」。
2. 复制 [HTTP 版](https://raw.githubusercontent.com/Lanmao09/Smart-Config-Kit/bilibili-surge/bilibili-surge/Bilibili-HTTP.sgmodule) 的链接地址，粘贴后添加并启用。HTTP 版无需证书。
3. 如果官方 App 的视频请求使用 HTTPS，关掉 HTTP 版，改用 [HTTP + HTTPS 版](https://raw.githubusercontent.com/Lanmao09/Smart-Config-Kit/bilibili-surge/bilibili-surge/Bilibili-HTTPS.sgmodule)。在 Surge 中开启 HTTPS 解密，安装并信任 Surge 的 CA。

选择其中一个模块即可。Surge 会自动从 GitHub 下载脚本。已经装过 HTTP 版的用户，在 Surge 的模块列表里更新到 0.1.1。

## 查看是否生效

在 Surge 的脚本日志中找 `BTR accelerated`。这表示脚本已经拼出一个完整的 206 响应，日志同时显示节点、分块数、字节数和耗时。`BTR fallback` 表示某个子请求出错、校验失败或总耗时超过 1.2 秒，原请求继续按当前 Surge 配置处理。

如果一直没有这两种日志，在请求列表确认是否有 `upos-…` 的 `/upgcxcode/…m4s` 请求。模块处理带明确起止位置的单段 Range 请求。普通 UPOS 域名支持 **256 KiB 到 1 MiB**。HTTP 0.1.1 也支持具备 B 站 iPhone 播放签名、客户端标识和点播路径的公网 IPv4 直连，端口为 80 或 8000，尺寸为 **128 KiB 到 1 MiB**。若要判断有没有变快，同一网络、同一清晰度、同一段视频分别开关模块，比较起播、拖动恢复时间和卡顿次数。

## 选择 CDN

默认 `argument="cdn=origin"` 使用 App 自己选的 CDN。有自定义模块文件时，可以用下面的值对比线路：

| 参数 | 分片下载节点 |
| --- | --- |
| `cdn=origin` | App 原节点 |
| `cdn=cn` | `upos-sz-mirrorcoso1.bilivideo.com` |
| `cdn=overseas` | `upos-hz-mirrorakam.akamaized.net` |

指定节点时保留原始路径、签名查询参数和 HTTP/HTTPS 协议。脚本把同一段拆成最多四个并行请求，逐块检查 206、Content-Range、字节数及文件校验信息的一致性，再一次性返回。备选节点拒绝签名或返回不匹配的内容时，整个请求回退到 App 的原地址。IP 直连的分片始终留在 App 给出的原地址和端口。手动切换 CDN 只适用于普通 UPOS 域名，参数切换时请保留 HTTP 版的 `&ip=1`。直播、播放清单和其他中继路径按原请求处理。

已在本地模拟 Surge 和 CDN 校验拼接、节点切换及失败回退。官方 B 站 App 在 iPhone 上能命中多少请求，以及开关模块的实际速度差异，仍需真机验证。

参考：[Bilibili 线程撕裂者](https://github.com/MrTangLuyao/Bilibili-thread-ripper)、[移动端项目的抓包记录](https://github.com/vic233333/Bilibili-thread-ripper-mobile)、[Surge 脚本接口](https://manual.nssurge.com/scripting/http-request.html)。
