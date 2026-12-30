# 友局 GatherBoard (`lily-youju`)

好朋友之间的**日程日历与聚会筹备协作看板**。把分散在微信群里的休假时间、晚到早退、顺路拼车、桌游食材分工与 AA 账单沉淀到同一个手账风看板中，让每次开黑、聚餐、滑雪或跨年出游都能轻松成行。

- **线上访问**：https://lily-youju.cloud.run（备用默认地址：https://lily-youju-1075629484823.asia-southeast1.run.app）
- **产品设计文档**：[docs/prd.md](./docs/prd.md) ｜ **需求台账**：[docs/requirements.md](./docs/requirements.md) ｜ **变更日志**：[CHANGELOG.md](./CHANGELOG.md)

---

## 核心功能

- **多圈子隔离与权限体系**
  - 支持**免 Google 邀请链接/口令一键建号**（可选随时绑定账号密码跨设备登录）与 **Google 账号登录**；支持创建多个互相隔离的社交圈子（如「开黑小队」「滑雪跨年群」），首次建圈可勾选初始化 3 张示例活动方便体验。
  - 通过专属邀请链接（`?join=CODE`）或 8 位邀请口令加入圈子；成员可在圈内自定义昵称、Emoji 与头像颜色。
  - 完整的 **圈主 / 协管员 / 活动发起人 / 普通成员** 权限控制：圈主可重置或停用邀请口令、任免协管员；管理员与发起人可置顶重点活动、切换「全员共编 / 仅发起人改核心信息」、敲定并锁定时间地点与 AA 账单。
- **友局日程日历（通用日程看板）**
  - 底层保留绿色热力底色直观呈现多人空闲重合度（支持单次区间与周期重复），上层叠加组局活动状态标记（`已锁定` / `筹备中` / `循环局` / `凑时间候选` / `已归档`），支持跨日与循环期次展开。
  - 提供常驻图层开关（`人员空闲` / `组局活动` / `与我相关`）与折叠高级筛选（状态、类别、我的报名、指定成员），点击日期同步查看当日活动与有空名单，点击活动直达对应期次详情抽屉，并支持一键发起该日组局与从看板卡片「在日历定位」。
- **三态组局活动（含发起人信息 & 按需模块配置）**
  - **单次固定时间**：明确起止时间与地点，适合跨年聚会、周末聚餐。
  - **周期重复活动**：支持每周 / 每两周循环，**每期自动独立生成报名与筹备面板**，本周请假不影响下周循环。
  - **待定凑时间**：提供 2~6 个候选日期并自动提示日历休假重合人数，投票后由发起人或管理员**一键敲定并锁定**。
  - **按需启用可选模块**：卡片外层与详情头部展示**活动发起人与发起时间**；`顺路拼车 / 物资分工 / AA 账单` 支持按主题智能预选与工具栏末端 `+ 模块` 一键增减，未配置栏目不占位且兼容历史活动数据。
- **五大结构化筹备模块**
  - **精细报名（RSVP）**：`参加 / 待定 / 不去` + `全程 / 晚到(时间) / 提前走(时间) / 晚到+早走` + `带家属朋友 (+N)`，实时汇总预计人数；**已报名后自动折叠为顶部单行状态条并外显「更新报名」按钮**，将报名名单与最新评论动态前置同屏展示。
  - **顺路拼车（按需开启）**：车主发空位、乘客求捎带，占座与认领经服务端事务校验，防止并发超员。
  - **物资与分工清单（按需开启）**：按「食物酒水 / 桌游卡牌设备 / 订票与住宿 / 其他物资」分类添加，全员可补充缺口、一键认领「我来带」并勾选完成。
  - **按需 AA 账单结算（按需开启）**：零花费局默认不显示，线下局一键开启；采用整数「分」存储与计算，支持按 `+N` 外挂权重、按人头均摊或勾选指定成员分摊，自动生成**最少转账次数方案**并支持双向确认结清（付款人标记已转 → 收款人确认收款）。
  - **评论与动态留痕（含编辑变更强提示）**：自由留言讨论，配合不可篡改的操作时间线（显示操作人昵称）；他人编辑活动信息时，卡片外层、详情置顶横幅与动态时间线同步给出三级显著提醒（支持「核对/更新报名」与「我知道了」）。
- **微信群联动**
  - 每张活动卡片一键复制 3 种排版文案：**完整进度摘要**（自动略过未启用的可选模块并附发起人）、**精简催报名文案**、**AA 结算清单**。
  - 时间敲定后一键导出标准 **`.ics` 日历文件**（周期活动含 `RRULE` 重复规则），直接导入手机系统日历开启提醒。
  - 回访时根据上次浏览时间自动标记「新动态」圆点角标。

---

## 技术架构与目录结构

- **前端**：React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + `lucide-react`
- **后端**：Express 4 + Firebase Admin SDK（校验 ID Token，承接圈子生命周期、权限管理、拼车原子占座、AA 账单校验与双向结算状态机）
- **数据与认证**：Cloud Firestore Enterprise（命名数据库 `lily-youju-db`）+ Firebase Authentication（匿名免密 / 账号密码 / Google 登录）
- **部署托管**：Google Cloud Run（`asia-southeast1`，`nodejs22`）

```text
.
├── server.js                    # Express 服务：静态托管 dist/ + 鉴权业务 API
├── firestore.rules              # Firestore 最小权限安全规则
├── firebase-blueprint.json      # Firestore 实体与集合路径蓝图
├── firebase-applet-config.json  # Firebase Web App 公开配置与 firestoreDatabaseId
├── eslint.config.js             # 安全规则 ESLint 配置
├── docs/
│   └── prd.md                   # 完整产品需求与架构设计文档
└── src/
    ├── App.tsx                  # 主应用壳层：认证监听、实时订阅、双端响应式布局
    ├── firebase.ts              # Firebase Web SDK 初始化与错误处理
    ├── types.ts                 # 类型定义与手账主题色配置
    ├── utils/
    │   ├── aaSettlement.ts      # 整数分 AA 分摊与最少转账算法
    │   ├── icsAndSummary.ts     # .ics 日历生成、周期期次与群聊摘要排版
    │   └── api.ts               # 带 Firebase ID Token 的后端请求封装
    └── components/
        ├── LandingPreview.tsx       # 未登录交互式手账预览与登录引导
        ├── AvailabilityCalendar.tsx # 友局日程日历（空闲热力 + 活动叠加与筛选）
        ├── EventCard.tsx            # 组局看板卡片
        ├── EventDetailDrawer.tsx    # 活动详情抽屉（五大筹备模块）
        ├── CreateEditEventModal.tsx # 创建 / 编辑组局弹窗
        └── CircleAdminModal.tsx     # 圈子切换、建圈、邀请、名片与权限管理
```

> **说明**：[firebase-applet-config.json](./firebase-applet-config.json) 保存的是公开的 Firebase Web App 客户端配置与命名数据库 ID（`lily-youju-db`），不含任何服务端私钥。

---

## 本地开发

### 环境要求
- Node.js `>= 22`
- `bun`（推荐）或 `npm`
- 已配置 Google Cloud 项目权限的 `gcloud` CLI（用于规则发布与部署）

### 常用命令

```bash
# 1. 安装依赖
bun install

# 2. 校验 Firestore 安全规则语法与推荐规范
npm run lint:rules

# 3. 仅启动前端开发服务器（/api 自动代理到 http://localhost:8080）
bun run dev

# 4. 构建前端并通过 Node 启动完整服务（默认端口 8080）
bun run build
npm start
```

> 本地测试 Google 登录时，请使用 `http://localhost:8080` 访问（不要使用 `127.0.0.1`）。

---

## 发布安全规则与部署上线

### 1. 发布 Firestore 安全规则
每次修改 [firestore.rules](./firestore.rules) 后先运行 `npm run lint:rules`，再发布到 `lily-youju-db`：

```bash
gcloud alpha firebase security-rules release "cloud.firestore/lily-youju-db" \
  --source=firestore.rules \
  --project="<PROJECT_ID>" \
  --billing-project="<PROJECT_ID>" \
  --quiet
```

### 2. 部署到 Cloud Run（`--no-build` 精简包模式）
部署前构建前端产物并仅保留运行时依赖（`express` 与 `firebase-admin`）：

```bash
bun run build
rm -rf node_modules && bun install --production

CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy lily-youju \
  --project="<PROJECT_ID>" \
  --billing-project="<PROJECT_ID>" \
  --source . --no-build --base-image=nodejs22 --run-upload \
  --region=asia-southeast1 --allow-unauthenticated \
  --max=1 --no-cpu-boost \
  --labels=managed-by=antigravity --quiet
```

- [.gcloudignore](./.gcloudignore) 已对 `/src/`、`/docs/`、`/README.md` 等根目录开发与文档文件做根路径锚定排除，避免误伤 `node_modules/*/src/` 等运行时依赖子目录。
- 如有新的访问域名（含自定义 `.cloud.run` 域名），需同步添加到 Firebase Auth 的授权域名列表中，确保 Google 登录弹窗正常工作。

---

## 许可说明

私人项目仓库，当前未附带开源许可证；如需调整或对外开源，可补充对应 `LICENSE` 文件。
