新活: #{{issue}}{{#if title}} {{title}}{{/if}}{{#if url}} ({{url}}){{/if}}
群里原话: {{note}}{{#if shared}}
{{shared}}{{/if}}
- 先 `hxoa ckpt plan "步骤一; 步骤二"`, 每做完一步 `hxoa ckpt <阶段> "<做了什么>" --step N`, 群里的进度卡跟着走; 卡住时 `hxoa ckpt block "<卡在哪, 要我定什么>"`。
- 分支名带 issue 号: `hxoa/<你的身份>-{{issue}}-<短名>`; PR 正文写 `Closes #{{issue}}`, 合入后进度卡自动收成已完成。
