---
name: excel-operate
description: 用 computer 工具在 WPS 表格 / Excel 里做表、填数、改格式、另存为。需要打开表格、写入数据、保存文件时使用。
---

# 表格操作（WPS 表格 / Excel）

## 铁律

1. **不要用脚本生成 xlsx/csv 再打开**。必须打开空白程序，在界面里操作。
2. **不要靠坐标猜单元格**。一律用 `goto_cell`（名称框定位），列宽不等、窗口缩放都不会错。
3. **不要一格截一次图**。整表一次做完，最后 `read_cell` 抽查或 `verify` 逐格核对。
4. 单元格还在编辑状态时点名称框会被忽略——`goto_cell` 内部已经处理（先 Enter 提交）。

## 做一张表（最省事）

```
computer { action: "table", app: "excel", rows: [
  ["序号","物品名称","数量"],
  ["1","牙刷","2"],
  ["2","毛巾","3"]
] }
```

它会：打开程序 → 新建 → 定位 A1 → 逐格填 → 表头加粗 → 逐格核对。

**竖排数据**（序号 1..5 这种）用 `columns`：

```
computer { action: "fill", columns: [[1,2,3,4,5]], start: "A2" }
```

## 逐格控制

```
computer { action: "goto_cell", addr: "B3" }   // 跳到 B3（名称框）
computer { action: "type", text: "毛巾" }
computer { action: "read_cell" }               // 读当前格：地址 + 内容
```

## 八方向移动

```
computer { action: "nav", dir: "right", times: 3 }   // 方向：left/right/up/down/home/end/pgup/pgdown
```

## 保存 / 另存为

菜单是自绘的，UIA 读不到，用 `menu_click`：

```
computer { action: "menu_click", menu: "文件", item: "另存为" }
```

第一次需要给相对坐标（从截图量，0~1）：

```
computer { action: "menu_click", menu: "文件", item: "另存为", relX: 0.133, relY: 0.042 }
```

点成功会自动记住，下次直接点。WPS 实测：`文件` 在菜单栏，`另存为` 相对坐标 `0.133, 0.042`。

保存框里：点「文件名」框 → Ctrl+A → 输入名字 → 点「保存」；选盘就点左侧「此电脑」→ 双击目标盘。

## 弹窗挡路

```
computer { action: "dismiss" }    // 关掉挡住的对话框（优先取消/不保存/关闭，绝不点保存）
```

## 校验

- `read_cell` 读当前格内容（名称框 + 编辑栏，不靠截图）
- `table` / `fill` 默认逐格核对，返回「核对通过」或列出不符的格子

## 常见坑

| 现象 | 原因 | 处理 |
|---|---|---|
| 字全堆在一个格 | 单元格还在编辑状态就点别处 | 先 `key: "enter"` 提交 |
| 点名称框没反应 | 同上 | 用 `goto_cell`（已处理） |
| 列宽不一时越往右越偏 | 用了固定坐标 | 改用 `goto_cell` |
| 另存为找不到 | 自绘菜单 | 用 `menu_click` + 相对坐标 |
