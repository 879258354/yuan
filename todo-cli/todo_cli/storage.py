"""数据模型与 JSON 存储层。

定义 Task 数据结构，并负责 todos.json 的读写。
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path

#: 默认数据文件路径（与包同级目录下的 todos.json）
DEFAULT_DATA_FILE = Path(__file__).resolve().parent.parent / "todos.json"


@dataclass
class Task:
    """单个待办任务。

    Attributes:
        id: 自增唯一标识。
        title: 任务标题。
        done: 是否已完成。
        created_at: 创建时间（ISO 格式字符串）。
        completed_at: 完成时间，未完成时为 None。
    """

    id: int
    title: str
    done: bool = False
    created_at: str = field(default_factory=lambda: datetime.now().isoformat(timespec="seconds"))
    completed_at: str | None = None


def load_tasks(data_file: Path = DEFAULT_DATA_FILE) -> list[Task]:
    """从 JSON 文件加载任务列表。

    文件不存在或内容损坏时返回空列表。

    Args:
        data_file: JSON 数据文件路径。

    Returns:
        任务列表。
    """
    if not data_file.exists():
        return []
    try:
        raw = json.loads(data_file.read_text(encoding="utf-8"))
        return [Task(**item) for item in raw]
    except (json.JSONDecodeError, TypeError, KeyError):
        return []


def save_tasks(tasks: list[Task], data_file: Path = DEFAULT_DATA_FILE) -> None:
    """将任务列表写入 JSON 文件（UTF-8、缩进美化）。

    Args:
        tasks: 任务列表。
        data_file: JSON 数据文件路径。
    """
    data_file.write_text(
        json.dumps([asdict(t) for t in tasks], ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def next_id(tasks: list[Task]) -> int:
    """计算下一个可用的任务 ID。

    Args:
        tasks: 现有任务列表。

    Returns:
        最大 ID + 1，空列表时为 1。
    """
    return max((t.id for t in tasks), default=0) + 1
