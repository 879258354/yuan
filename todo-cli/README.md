# todo-cli 命令行待办事项管理工具

纯 Python 标准库实现，数据保存为 `todos.json`。

## 使用

```bash
cd todo-cli
python -m todo_cli add "写周报"     # 添加
python -m todo_cli list            # 列出全部
python -m todo_cli list --pending  # 仅未完成
python -m todo_cli done 1          # 完成 #1
python -m todo_cli delete 1        # 删除 #1
```

## 结构

- `todo_cli/storage.py` — Task 数据模型 + JSON 读写
- `todo_cli/service.py` — 增删改查业务逻辑
- `todo_cli/cli.py` — argparse 命令行入口
