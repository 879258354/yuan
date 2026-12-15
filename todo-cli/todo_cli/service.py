"""业务逻辑层：添加、列出、完成、删除任务。"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path

from .storage import DEFAULT_DATA_FILE, Task, load_tasks, next_id, save_tasks


class TodoError(Exception):
    """业务逻辑异常（如任务不存在）。"""


class TodoService:
    """待办事项服务，封装全部增删改查操作。

    Attributes:
        data_file: JSON 数据文件路径。
    """

    def __init__(self, data_file: Path = DEFAULT_DATA_FILE) -> None:
        """初始化服务。

        Args:
            data_file: JSON 数据文件路径，默认为项目下 todos.json。
        """
        self.data_file = data_file

    def add(self, title: str) -> Task:
        """添加一个任务。

        Args:
            title: 任务标题，去除首尾空白后不能为空。

        Returns:
            新建的任务对象。

        Raises:
            TodoError: 标题为空。
        """
        title = title.strip()
        if not title:
            raise TodoError("任务标题不能为空")
        tasks = load_tasks(self.data_file)
        task = Task(id=next_id(tasks), title=title)
        tasks.append(task)
        save_tasks(tasks, self.data_file)
        return task

    def list(self, show_all: bool = True) -> list[Task]:
        """列出任务。

        Args:
            show_all: True 返回全部；False 仅返回未完成任务。

        Returns:
            任务列表（按 ID 排序）。
        """
        tasks = load_tasks(self.data_file)
        if not show_all:
            tasks = [t for t in tasks if not t.done]
        return sorted(tasks, key=lambda t: t.id)

    def complete(self, task_id: int) -> Task:
        """将任务标记为完成。

        Args:
            task_id: 任务 ID。

        Returns:
            更新后的任务对象。

        Raises:
            TodoError: 任务不存在或已完成。
        """
        tasks = load_tasks(self.data_file)
        task = self._find(tasks, task_id)
        if task.done:
            raise TodoError(f"任务 #{task_id} 已经是完成状态")
        task.done = True
        task.completed_at = datetime.now().isoformat(timespec="seconds")
        save_tasks(tasks, self.data_file)
        return task

    def delete(self, task_id: int) -> Task:
        """删除任务。

        Args:
            task_id: 任务 ID。

        Returns:
            被删除的任务对象。

        Raises:
            TodoError: 任务不存在。
        """
        tasks = load_tasks(self.data_file)
        task = self._find(tasks, task_id)
        tasks.remove(task)
        save_tasks(tasks, self.data_file)
        return task

    @staticmethod
    def _find(tasks: list[Task], task_id: int) -> Task:
        """按 ID 查找任务。

        Args:
            tasks: 任务列表。
            task_id: 任务 ID。

        Returns:
            匹配的任务对象。

        Raises:
            TodoError: 未找到对应任务。
        """
        for task in tasks:
            if task.id == task_id:
                return task
        raise TodoError(f"任务 #{task_id} 不存在")
