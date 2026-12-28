{{from}} 在群「{{room}}」说: {{text}}{{#if scene}}
{{scene}}{{/if}}{{#if topic}}
{{topic}}{{/if}}{{#if shared}}
{{shared}}{{/if}}{{#if scope}}
(你是{{scope}}的范围 Agent, 这个群 id 是 {{roomId}}; 要参考别的群的讨论, 用 hxaioa ctx search <词> --task {{roomId}} 或 hxaioa ctx read <群> --task {{roomId}} 按需去读; 只能读这个群的人都看得到的群, 读到的只用来干活, 不原样转贴进来){{/if}}{{#if workspaces}}
{{workspaces}}{{/if}}
