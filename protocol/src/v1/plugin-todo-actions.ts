import type { Contribution } from "./plugin-v2";

// 待办的通用动作 (#1170): 与 plugins/hengxin666.todo/plugin.json 的 contributes.actions 同一份 (server/test/todo-migrate.test.ts 核对), 旧安装迁移时按它补上
export const TODO_ACTIONS: Contribution[] = [
  {
    "id": "hengxin666.todo.list_todos",
    "title": "列待办",
    "summary": "列出待办 (Markdown, 按日期和仓库分组, 子待办缩进), 默认只列未完成的",
    "ext": true,
    "input": {
      "type": "object",
      "properties": {
        "state": {
          "type": "string",
          "description": "active (默认, 未完成) / all / 或单个状态: open hold doing done"
        },
        "repo": {
          "type": "string",
          "description": "只看这个仓库 owner/name"
        },
        "days": {
          "type": "integer",
          "description": "只看最近 N 天创建的"
        },
        "channel": {
          "type": "string",
          "description": "群 id; 外部接入 key 固定为它自己的群, 不传时主人默认点子待办群, 云 Agent 默认它所在的群"
        }
      }
    }
  },
  {
    "id": "hengxin666.todo.add_todo",
    "title": "加待办",
    "summary": "新增一条待办, 返回它的 id",
    "write": true,
    "ext": true,
    "input": {
      "type": "object",
      "properties": {
        "title": {
          "type": "string",
          "description": "标题, 一句话"
        },
        "note": {
          "type": "string",
          "description": "补充说明"
        },
        "prio": {
          "type": "integer",
          "enum": [
            1,
            2,
            3
          ],
          "description": "1 急, 2 普通, 3 以后"
        },
        "state": {
          "type": "string",
          "enum": [
            "open",
            "hold",
            "doing",
            "done"
          ],
          "description": "open 待进行, hold 挂起, doing 进行中, done 已完成"
        },
        "repo": {
          "type": "string",
          "description": "关联仓库 owner/name"
        },
        "issue": {
          "type": "integer",
          "description": "关联的 issue 号"
        },
        "parent": {
          "type": "string",
          "description": "父待办 id"
        },
        "area": {
          "type": "string",
          "description": "分区: 生活 / 开发 / 工作 等短词"
        },
        "due": {
          "type": "integer",
          "description": "截止时间, 毫秒时间戳"
        },
        "remind": {
          "type": "integer",
          "description": "截止前几分钟提醒, 0 为到点 (要先有 due)"
        },
        "alarm": {
          "type": "boolean",
          "description": "到点手机按闹钟持续响铃 (要先有 remind)"
        },
        "star": {
          "type": "boolean",
          "description": "重点, 显示在总览"
        },
        "every": {
          "type": "object",
          "description": "周期 {unit: day/week/month/year, n: 每几个单位, tz: 时区偏移分钟}, 完成后自动排下一期 (要先有 due)"
        },
        "channel": {
          "type": "string",
          "description": "群 id; 外部接入 key 固定为它自己的群, 不传时主人默认点子待办群, 云 Agent 默认它所在的群"
        }
      },
      "required": [
        "title"
      ]
    }
  },
  {
    "id": "hengxin666.todo.update_todo",
    "title": "改待办",
    "summary": "按 id 修改待办 (状态, 标题, 关联 issue 等), 只传要改的字段",
    "write": true,
    "ext": true,
    "input": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "待办 id"
        },
        "title": {
          "type": "string",
          "description": "标题, 一句话"
        },
        "note": {
          "type": "string",
          "description": "补充说明"
        },
        "prio": {
          "type": "integer",
          "enum": [
            1,
            2,
            3
          ],
          "description": "1 急, 2 普通, 3 以后"
        },
        "state": {
          "type": "string",
          "enum": [
            "open",
            "hold",
            "doing",
            "done"
          ],
          "description": "open 待进行, hold 挂起, doing 进行中, done 已完成"
        },
        "repo": {
          "type": "string",
          "description": "关联仓库 owner/name"
        },
        "issue": {
          "type": "integer",
          "description": "关联的 issue 号"
        },
        "parent": {
          "type": "string",
          "description": "父待办 id"
        },
        "area": {
          "type": "string",
          "description": "分区: 生活 / 开发 / 工作 等短词"
        },
        "due": {
          "type": "integer",
          "description": "截止时间, 毫秒时间戳"
        },
        "remind": {
          "type": "integer",
          "description": "截止前几分钟提醒, 0 为到点 (要先有 due)"
        },
        "alarm": {
          "type": "boolean",
          "description": "到点手机按闹钟持续响铃 (要先有 remind)"
        },
        "star": {
          "type": "boolean",
          "description": "重点, 显示在总览"
        },
        "every": {
          "type": "object",
          "description": "周期 {unit: day/week/month/year, n: 每几个单位, tz: 时区偏移分钟}, 完成后自动排下一期 (要先有 due)"
        },
        "channel": {
          "type": "string",
          "description": "群 id; 外部接入 key 固定为它自己的群, 不传时主人默认点子待办群, 云 Agent 默认它所在的群"
        }
      },
      "required": [
        "id"
      ]
    }
  },
  {
    "id": "hengxin666.todo.review_item",
    "title": "评审件",
    "summary": "负责人交图提交评审, 驳回后重新提交 (带 diff), 撤下, 换负责人, 或看一件的状态; 点头与驳回只有主人在界面上点",
    "write": true,
    "ext": true,
    "input": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "评审件的待办 id (主人话里登记的是 rv-<原话 seq>)"
        },
        "call": {
          "type": "string",
          "enum": [
            "show",
            "submit",
            "resubmit",
            "retract",
            "assign"
          ],
          "description": "show 看状态, submit 交图提交评审, resubmit 驳回后重新提交, retract 撤下回待出图, assign 换负责人"
        },
        "art": {
          "type": "string",
          "description": "图链接, 一行一张, 每张末尾写 |实截 (对齐真实 UI 的截图) 或 |示意 (简易示意, 非权威)"
        },
        "link": {
          "type": "string",
          "description": "直接链接 (issue / PR / 评论)"
        },
        "owner": {
          "type": "string",
          "description": "负责人名字"
        },
        "opts": {
          "type": "string",
          "description": "决策选项, 一行一条, 点头 / 驳回各会怎样"
        },
        "diff": {
          "type": "string",
          "description": "重新提交时这一版改了什么"
        },
        "why": {
          "type": "string",
          "description": "撤下理由"
        },
        "channel": {
          "type": "string",
          "description": "群 id, 同改待办"
        }
      },
      "required": [
        "id",
        "call"
      ]
    }
  }
];
