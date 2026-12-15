"""命令行入口：解析参数并调用 TodoService。

用法示例：
    python -m todo_cli add "写周报"
    python -m todo_cli list [--pending]
    python -m todo_cli done 1
    python -m todo_cli delete 1
"""

from __future__ import annotations

import argparse
import sys

from .service import TodoError, TodoService

#: 状态显示符号
ICON_DONE = "[x]"
ICON_PENDING = "[ ]"


def build_parser() -> argparse.ArgumentParser:
    """构建 argparse 参数解析器。

    Returns:
        配置好 add/list/done/delete 子命令的解析器。
    """
    parser = argparse.ArgumentParser(
        prog="todo",
        description="命令行待办事项管理工具（数据保存为 todos.json）",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_add = sub.add_parser("add", help="添加任务")
    p_add.add_argument("title", help="任务标题")

    p_list = sub.add_parser("list", help="列出任务")
    p_list.add_argument("--pending", action="store_true", help="仅显示未完成任务")

    p_done = sub.add_parser("done", help="完成任务")
    p_done.add_argument("id", type=int, help="任务 ID")

    p_del = sub.add_parser("delete", help="删除任务")
    p_del.add_argument("id", type=int, help="任务 ID")

    return parser


def _print_tasks(tasks) -> None:
    """格式化打印任务列表。

    Args:
        tasks: 任务对象可迭代序列。
    """
    if not tasks:
        print("（暂无任务）")
        return
    for t in tasks:
        mark = ICON_DONE if t.done else ICON_PENDING
        print(f"{mark} #{t.id} {t.title}")


def main(argv: list[str] | None = None) -> int:
    """命令行主入口。

    Args:
        argv: 参数列表，None 时读取 sys.argv。

    Returns:
        进程退出码，0 成功，1 出错。
    """
    args = build_parser().parse_args(argv)
    service = TodoService()
    try:
        if args.command == "add":
            task = service.add(args.title)
            print(f"已添加 #{task.id}: {task.title}")
        elif args.command == "list":
            _print_tasks(service.list(show_all=not args.pending))
        elif args.command == "done":
            task = service.complete(args.id)
            print(f"已完成 #{task.id}: {task.title}")
        elif args.command == "delete":
            task = service.delete(args.id)
            print(f"已删除 #{task.id}: {task.title}")
    except TodoError as exc:
        print(f"错误: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
