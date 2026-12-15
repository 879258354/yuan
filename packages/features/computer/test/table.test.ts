import { describe, test, expect } from "bun:test"
import { PRESETS, normalize, validate, trimColor, RANK, FAMILY } from "../src/table/spec"
import { audit, edgePass, addrOf, parseAddr, colName, textWidth } from "../src/table/audit"
import { makeGolden, makeBadSet } from "../src/table/mutate"
import { planRepair } from "../src/table/exec"
import { expectedLines, longLines, lookReport } from "../src/table/visual"
import type { SheetState } from "../src/table/contracts"

const DATA = [
  ["物品", "数量", "单价"],
  ["A4 纸", "12", "25.00"],
  ["笔记本", "3", "18.50"],
  ["签字笔", "20", "3.00"],
  ["文件夹", "8", "12.00"],
]

function threeLineSpec() {
  return normalize({
    preset: "threeLine",
    columns: [
      { title: "物品", width: 10 },
      { title: "数量", format: "0", width: 8 },
      { title: "单价", format: "#,##0.00", width: 10 },
    ],
  })
}

function gridSpec() {
  return normalize({
    preset: "grid",
    columns: [
      { title: "物品", width: 10 },
      { title: "数量", format: "0", width: 8 },
      { title: "单价", format: "#,##0.00", width: 10 },
    ],
  })
}

function zebraSpec() {
  return normalize({
    preset: "zebra",
    columns: [
      { title: "物品", width: 10 },
      { title: "数量", format: "0", width: 8 },
      { title: "单价", format: "#,##0.00", width: 10 },
    ],
  })
}

function reportSpec() {
  return normalize({
    preset: "report",
    columns: [
      { title: "物品", width: 10 },
      { title: "数量", format: "0", width: 8 },
      { title: "单价", format: "#,##0.00", width: 10 },
    ],
  })
}

describe("spec 规范", () => {
  test("三套预设补全后都能通过自身校验", () => {
    const cols = [{ title: "物品" }, { title: "数量", format: "0" }]
    for (const preset of ["threeLine", "grid", "zebra", "report"] as const) {
      const spec = normalize({ preset, columns: cols })
      expect(validate(spec)).toEqual([])
    }
  })

  test("normalize 保留预设默认值，只覆盖传入字段", () => {
    const spec = normalize({ preset: "threeLine", columns: [{ title: "A" }] })
    expect(spec.borders.outer).toBe("medium")
    expect(spec.borders.headerBottom).toBe("thin")
    expect(spec.borders.insideV).toBe("none")
    expect(spec.header.bold).toBe(true)
    expect(spec.rowHeight).toBe(26)
  })

  test("三套预设的边框语义不同", () => {
    expect(PRESETS.threeLine.borders.insideH).toBe("none")
    expect(PRESETS.grid.borders.insideH).toBe("thin")
    expect(PRESETS.zebra.stripe).not.toBeNull()
  })

  test("报表预设自带表头底色 + 斑马纹 + 全框线（交付用，不需要再调）", () => {
    const s = reportSpec()
    expect(s.header.fill).toBeTruthy()
    expect(s.stripe).toBeTruthy()
    expect(s.borders.insideH).toBe("thin")
    expect(s.borders.insideV).toBe("thin")
    expect(s.header.bold).toBe(true)
  })

  test("validate 能指出非法输入", () => {
    const bad = normalize({ preset: "threeLine", columns: [{ title: "" }], rowHeight: 4 })
    const errs = validate(bad)
    expect(errs.some((e) => e.includes("title"))).toBe(true)
    expect(errs.some((e) => e.includes("rowHeight"))).toBe(true)
  })

  test("颜色归一化", () => {
    expect(trimColor("#fff")).toBe("#FFFFFF")
    expect(trimColor("ff0000")).toBe("#FF0000")
  })

  test("线型族与粗细等级", () => {
    expect(FAMILY.dashed).toBe("dash")
    expect(FAMILY.thin).toBe("solid")
    expect(RANK.medium).toBeGreaterThan(RANK.thin)
  })
})

describe("地址工具", () => {
  test("列名与地址互相换算", () => {
    expect(colName(1)).toBe("A")
    expect(colName(26)).toBe("Z")
    expect(colName(27)).toBe("AA")
    expect(addrOf(3, 2)).toBe("B3")
    expect(parseAddr("AA3")).toEqual({ row: 3, col: 27 })
    expect(parseAddr("bad")).toBeNull()
  })

  test("中文宽度按 2 算", () => {
    expect(textWidth("ab")).toBe(2)
    expect(textWidth("中文")).toBe(4)
    expect(textWidth("A4 纸")).toBe(5)
  })
})

describe("边判定", () => {
  test("虚线不能顶替实线", () => {
    expect(edgePass("thin", "dashed")).toBe(false)
    expect(edgePass("dashed", "thin")).toBe(false)
  })

  test("更粗的实线可以满足细实线要求", () => {
    expect(edgePass("thin", "medium")).toBe(true)
    expect(edgePass("medium", "thin")).toBe(false)
  })

  test("要求有线时无线判错，要求无线时多线判错", () => {
    expect(edgePass("thin", "none")).toBe(false)
    expect(edgePass("none", "thin")).toBe(false)
    expect(edgePass("none", "none")).toBe(true)
  })
})

describe("审计：正例", () => {
  test("三线表正例得满分", () => {
    const spec = threeLineSpec()
    const golden = makeGolden(spec, DATA)
    const r = audit(spec, golden)
    expect(r.hardPass).toBe(true)
    expect(r.fail).toBe(0)
    expect(r.score).toBe(100)
    expect(r.verdict).toBe("good")
  })

  test("全框线正例得满分", () => {
    const spec = gridSpec()
    const r = audit(spec, makeGolden(spec, DATA))
    expect(r.fail).toBe(0)
    expect(r.score).toBe(100)
  })

  test("斑马纹正例得满分", () => {
    const spec = zebraSpec()
    const r = audit(spec, makeGolden(spec, DATA))
    expect(r.fail).toBe(0)
    expect(r.score).toBe(100)
  })

  test("三线表的内部横竖线必须是 none（线型语义生效）", () => {
    const spec = threeLineSpec()
    const st = makeGolden(spec, DATA)
    // 人为加一条内部竖线 → 三线表应判它多余
    st.cells["A2"].edges.right = "thin"
    const r = audit(spec, st)
    expect(r.items.find((i) => i.id === "b-inside-v")?.pass).toBe(false)
  })
})

describe("修复器：只修失败项，修完能过审计", () => {
  // 把操作序列套用到状态上（模拟 COM 侧的效果），用来验证「计划」本身正确。
  function simulate(st: SheetState, ops: any[]): SheetState {
    const out: SheetState = {
      ...st,
      cells: Object.fromEntries(Object.entries(st.cells).map(([k, v]) => [k, { ...v, edges: { ...v.edges } }])),
      colWidths: [...st.colWidths],
      rowHeights: [...st.rowHeights],
    }
    const parse = (range: string) => {
      const [a, b] = range.split(":")
      const p1 = parseAddr(a)
      const p2 = parseAddr(b || a)
      if (!p1 || !p2) return null
      return { r1: p1.row, c1: p1.col, r2: p2.row, c2: p2.col }
    }
    const cellsIn = (r: { r1: number; c1: number; r2: number; c2: number }) => {
      const list: Array<{ r: number; c: number }> = []
      for (let r0 = r.r1; r0 <= r.r2; r0++) for (let c0 = r.c1; c0 <= r.c2; c0++) list.push({ r: r0, c: c0 })
      return list
    }
    for (const op of ops) {
      if (op.op === "clearBorders") {
        const rg = parse(op.range)
        if (!rg) continue
        for (const { r, c } of cellsIn(rg)) {
          const cell = out.cells[addrOf(r, c)]
          if (cell) cell.edges = { top: "none", right: "none", bottom: "none", left: "none" }
        }
      } else if (op.op === "border") {
        const rg = parse(op.range)
        if (!rg) continue
        const set = (r: number, c: number, e: keyof SheetState["cells"][string]["edges"]) => {
          const cell = out.cells[addrOf(r, c)]
          if (cell) cell.edges[e] = op.style
        }
        if (op.edge === "out") {
          for (const { r, c } of cellsIn(rg)) {
            if (r === rg.r1) set(r, c, "top")
            if (r === rg.r2) set(r, c, "bottom")
            if (c === rg.c1) set(r, c, "left")
            if (c === rg.c2) set(r, c, "right")
          }
        } else if (op.edge === "insideH") {
          for (let r = rg.r1; r < rg.r2; r++) for (let c = rg.c1; c <= rg.c2; c++) set(r, c, "bottom")
        } else if (op.edge === "insideV") {
          for (let c = rg.c1; c < rg.c2; c++) for (let r = rg.r1; r <= rg.r2; r++) set(r, c, "right")
        } else {
          for (const { r, c } of cellsIn(rg)) set(r, c, op.edge as any)
        }
      } else if (op.op === "bold") {
        const rg = parse(op.range)
        if (!rg) continue
        for (const { r, c } of cellsIn(rg)) {
          const cell = out.cells[addrOf(r, c)]
          if (cell) cell.bold = op.on
        }
      } else if (op.op === "align") {
        const rg = parse(op.range)
        if (!rg) continue
        for (const { r, c } of cellsIn(rg)) {
          const cell = out.cells[addrOf(r, c)]
          if (cell) cell.hAlign = op.h
        }
      } else if (op.op === "format") {
        const rg = parse(op.range)
        if (!rg) continue
        for (const { r, c } of cellsIn(rg)) {
          const cell = out.cells[addrOf(r, c)]
          if (cell) cell.numberFormat = op.code
        }
      } else if (op.op === "fill") {
        const rg = parse(op.range)
        if (!rg) continue
        for (const { r, c } of cellsIn(rg)) {
          const cell = out.cells[addrOf(r, c)]
          if (cell) cell.fill = op.color ? trimColor(op.color) : null
        }
      } else if (op.op === "colWidth") {
        out.colWidths[op.col - 1] = op.w
      } else if (op.op === "rowHeight") {
        for (let r = op.from; r <= op.to; r++) out.rowHeights[r - 1] = op.h
      }
    }
    return out
  }

  test("满分表格不需要任何修复", () => {
    const spec = threeLineSpec()
    const golden = makeGolden(spec, DATA)
    const rep = audit(spec, golden)
    expect(planRepair(spec, golden.rows, golden.cols, rep, golden).length).toBe(0)
  })

  for (const specFn of [threeLineSpec, gridSpec, zebraSpec, reportSpec]) {
    test(`${specFn().name} 的全部反例都能被修好`, () => {
      const spec = specFn()
      const golden = makeGolden(spec, DATA)
      for (const bad of makeBadSet(spec, golden)) {
        const before = audit(spec, bad.state)
        const ops = planRepair(spec, bad.state.rows, bad.state.cols, before, bad.state)
        expect(ops.length).toBeGreaterThan(0)
        // 模拟执行一轮，若仍有剩余再修一轮（与 tool 里的循环一致）
        let st = simulate(bad.state, ops)
        let rep = audit(spec, st)
        let rounds = 1
        while (rep.score < 90 && rounds < 3) {
          const more = planRepair(spec, st.rows, st.cols, rep, st)
          if (!more.length) break
          st = simulate(st, more)
          rep = audit(spec, st)
          rounds++
        }
        expect({ kind: bad.kind, fail: rep.fail }).toEqual({ kind: bad.kind, fail: 0 })
      }
    })
  }
})

describe("视觉通道：长线判定", () => {
  test("三线表要求 3 条横线、2 条竖线", () => {
    const spec = threeLineSpec()
    expect(expectedLines(spec, 5, 3)).toEqual({ h: 3, v: 2 })
  })

  test("全框线要求逐行逐列的内部线", () => {
    const spec = gridSpec()
    expect(expectedLines(spec, 5, 3)).toEqual({ h: 3 + 3, v: 2 + 2 })
  })

  test("短小的选区/文字线会被过滤掉", () => {
    const lines = [
      { at: 100, from: 0, to: 400 },
      { at: 200, from: 10, to: 90 },
    ]
    expect(longLines(lines).map((l) => l.at)).toEqual([100])
  })

  test("一条线都没有时判失败，有线时给出条数", () => {
    const spec = threeLineSpec()
    const golden = makeGolden(spec, DATA)
    const none = lookReport(spec, golden, { h: [], v: [] })
    expect(none.ok).toBe(false)
    expect(none.text).toContain("没看到")

    const some = lookReport(spec, golden, {
      h: [
        { at: 10, from: 0, to: 300 },
        { at: 60, from: 0, to: 300 },
        { at: 260, from: 0, to: 300 },
      ],
      v: [
        { at: 0, from: 10, to: 260 },
        { at: 300, from: 10, to: 260 },
      ],
    })
    expect(some.ok).toBe(true)
    expect(some.hSeen).toBe(3)
    expect(some.vSeen).toBe(2)
    expect(some.box).toEqual({ x: 0, y: 10, w: 300, h: 250 })
  })
})

describe("审计：反例全部检出", () => {
  const spec = threeLineSpec()
  const golden = makeGolden(spec, DATA)
  const bads = makeBadSet(spec, golden)

  test("共生成了 9 个反例", () => {
    expect(bads.length).toBe(9)
  })

  for (const bad of bads) {
    test(`反例「${bad.label}」被检出 ${bad.expectFail.join(",")}`, () => {
      const r = audit(spec, bad.state as SheetState)
      const ids = r.items.filter((i) => !i.pass).map((i) => i.id)
      for (const want of bad.expectFail) {
        expect(ids).toContain(want)
      }
      const cap = bad.severity === "fatal" ? 75 : bad.severity === "ugly" ? 85 : 92
      expect(r.score).toBeLessThanOrEqual(cap)
      if (bad.severity === "fatal") expect(r.hardPass).toBe(false)
    })
  }

  test("每个反例的修复建议都指向具体位置", () => {
    for (const bad of bads) {
      const r = audit(spec, bad.state)
      expect(r.fixes.length).toBeGreaterThan(0)
      expect(r.fixes.every((f) => f.includes("：期望"))).toBe(true)
    }
  })
})
