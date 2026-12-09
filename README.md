# 品牌声明证据台

合成网点指标的内部审校与公开声明档案，全部数据、企业示例与岗位为本机演示，无外部服务。
使用 Node.js 22.23.4、Rollup 3.29.5、Playwright Core 1.56.0。

- `npm start` 打开 http://127.0.0.1:4173，公开目录可服务端读取，编辑工作台位于 /office。各页面可加 `?mode=full` 比较整包。
- `npm test` 执行来源、统计、审校、SQLite 事务、HTTP 测试。
- `npm run build` 生成实际分包、整包及清单。
- `npm run acceptance` 启动实际 Chromium 1194 进行冷缓存 412 像素、720 Kib/s下行下的完整中英文更正办理：先核对英文“仅文案更正”（中文原刊发不变），再核对来源真实更新后两个语言版本同时待复核与重发，并断言冷默认公开声明页脚本累计 ≤4 KiB。可用 CHROMIUM_EXECUTABLE 指定预装浏览器路径。

数据库默认 var/evidence.sqlite，可通过 EVIDENCE_DB 指定。一个工作区使用一个数据库。模拟角色 LIN 收录，YAN 编辑，ZHOU 审校，LU 刊发，仅用于本地演示。

同一回收指标的中英文说明归入同一**声明族**（如 `RECYCLE` 中文、`RECYCLE_EN` 英文）：两版共用事实口径（指标、报告月、比较月、网点范围），各自拥有独立的草稿、送审、审校与刊发链，不能单方面改变事实口径。每次刊发同时记录**文案版** `textVersion` 与**事实版（数据版）** `factVersion`：仅文字修订标记 `changeKind:"copy"`，文案版递增、事实版沿用；统计依据变化标记 `changeKind:"facts"`，事实版在族内推进、文案版重置。任一语言刊发后，另一语言事实未变的原刊发继续 `current` 有效，不会被冒充重新签发；统计来源更新时，引用该来源的两个语言版本同时变为 `recheck` 待复核。

每个网点、指标和月份是一条来源序列。新修订不删除旧版，迟来旧版不会取代当前。每期的比率按实际总分子与总分母计算，空样本与未提交分开。两期必须按相同网点比较，零总样本或者任一期有缺项时禁止送审。比例四舍五入到千分之一，百分点差从原数值计算后舍入。正式刊发依据必须与审校所见相同。任何有关来源更新都要求重新核校。旧刊发内容及来源保持按原版查看，重发则显示旧版已被替代。

## HTTP
GET /api/catalog、/api/sources（可用 site,metric,period,history=1）；POST /api/sources 传 site,metric,period,revision,document,summary,numerator,denominator。
POST /api/measure 预览（metric,period,baseline 可空,scope 网点编号数组）。
GET /api/work 和 /api/work/RECYCLE，POST /api/work 新建草稿（同预览字段另加 id 或 family,lang=zh|en,title,copy）。
POST /api/work/RECYCLE/{edit,propose,review,publish,reopen} 提交 expected（声明版本）、fingerprint（所见事实）、note；edit 同新建字段，review 另含 verdict=approve 或 return。
GET /api/family/RECYCLE 查看声明族内各语言的办理与公开状态。
所有办理写入附 actor 和 request（大写唯一编号）。相同输入与流水返回原办理结果。
GET /api/public（可用 lang,family,metric,period 过滤）、/api/public/RECYCLE/1（download=1 下载固定版本）、/api/compare/RECYCLE?prior=1&next=2（返回 changeKind、文案版与事实版对照）。

采集进度 /api/collection?period=2026-11 可按指标核对网点覆盖，零样本不是缺项。/api/impact?site=EAST&metric=reuse&period=2026-11&revision=1 查内部送审引用和已刊发版本。/api/register 支持 since、until、metric，download=1 导出公开目录。/api/verify/RECYCLE/1 按正式刊发引用找回旧版来源并重算，显示与原刊发是否一致。
