// topic-twins.test.ts 的状态码表 (身份 方法 路径 [正文] 状态), 来自改前代码
export const EXPECTED = `
主人 GET /1001/topics 200
主人 GET /1001/topics?all=1 200
主人 GET /1001/topics/{main} 200
主人 GET /1001/topics/{main}?before={max}&limit=1 200
主人 GET /1001/topics/999 404
主人 GET /1001/topics/{other} 404
主人 GET /1001/topics/{main}/edits 200
主人 GET /1001/topic-anchor 200
主人 GET /1001/topic-anchor?quote={a} 200
主人 POST /1001/topics "x" 400
主人 POST /1001/topics {"title":"新议题"} 200
主人 PATCH /1001/topics/{main} "x" 400
主人 PATCH /1001/topics/999 {"now":"x"} 404
主人 PATCH /1001/topics/{main} {"now":"改一下"} 200
主人 POST /1001/topics/{main}/edits/999/revert 404
主人 POST /1001/topics/{main}/edits/1/revert 200
主人 POST /1001/topics/{main}/close "x" 400
主人 POST /1001/topics/999/close {"conclusion":"完"} 404
成员 GET /1001/topics 200
成员 GET /1001/topics?all=1 200
成员 GET /1001/topics/{main} 200
成员 GET /1001/topics/{main}?before={max}&limit=1 200
成员 GET /1001/topics/999 404
成员 GET /1001/topics/{other} 404
成员 GET /1001/topics/{main}/edits 200
成员 GET /1001/topic-anchor 200
成员 GET /1001/topic-anchor?quote={a} 200
成员 POST /1001/topics "x" 400
成员 POST /1001/topics {"title":"新议题"} 200
成员 PATCH /1001/topics/{main} "x" 400
成员 PATCH /1001/topics/999 {"now":"x"} 404
成员 PATCH /1001/topics/{main} {"now":"改一下"} 200
成员 POST /1001/topics/{main}/edits/999/revert 404
成员 POST /1001/topics/{main}/edits/1/revert 200
成员 POST /1001/topics/{main}/close "x" 400
成员 POST /1001/topics/999/close {"conclusion":"完"} 404
陌生人 GET /1001/topics 403
陌生人 GET /1001/topics?all=1 403
陌生人 GET /1001/topics/{main} 403
陌生人 GET /1001/topics/{main}?before={max}&limit=1 403
陌生人 GET /1001/topics/999 403
陌生人 GET /1001/topics/{other} 403
陌生人 GET /1001/topics/{main}/edits 403
陌生人 GET /1001/topic-anchor 403
陌生人 GET /1001/topic-anchor?quote={a} 403
陌生人 POST /1001/topics "x" 403
陌生人 POST /1001/topics {"title":"新议题"} 403
陌生人 PATCH /1001/topics/{main} "x" 403
陌生人 PATCH /1001/topics/999 {"now":"x"} 403
陌生人 PATCH /1001/topics/{main} {"now":"改一下"} 403
陌生人 POST /1001/topics/{main}/edits/999/revert 403
陌生人 POST /1001/topics/{main}/edits/1/revert 403
陌生人 POST /1001/topics/{main}/close "x" 403
陌生人 POST /1001/topics/999/close {"conclusion":"完"} 403
接入key GET /1001/topics 200
接入key GET /1001/topics?all=1 200
接入key GET /1001/topics/{main} 200
接入key GET /1001/topics/{main}?before={max}&limit=1 200
接入key GET /1001/topics/999 404
接入key GET /1001/topics/{other} 404
接入key GET /1001/topics/{main}/edits 200
接入key GET /1001/topic-anchor 403
接入key GET /1001/topic-anchor?quote={a} 403
接入key POST /1001/topics "x" 403
接入key POST /1001/topics {"title":"新议题"} 403
接入key PATCH /1001/topics/{main} "x" 403
接入key PATCH /1001/topics/999 {"now":"x"} 403
接入key PATCH /1001/topics/{main} {"now":"改一下"} 403
接入key POST /1001/topics/{main}/edits/999/revert 403
接入key POST /1001/topics/{main}/edits/1/revert 403
接入key POST /1001/topics/{main}/close "x" 403
接入key POST /1001/topics/999/close {"conclusion":"完"} 403
读写令牌 GET /topics?room=1001&format=json 200
读写令牌 GET /topics?room=1001&all=1&format=json 200
读写令牌 GET /topics?room=1001 200
读写令牌 GET /topics?room=1002&format=json 403
读写令牌 GET /topics/{main}?format=json 200
读写令牌 GET /topics/{main} 200
读写令牌 GET /topics/{main}?before={max}&limit=1&format=json 200
读写令牌 GET /topics/999?format=json 404
读写令牌 GET /topics/{other}?format=json 404
读写令牌 GET /topics/{main}/edits 200
读写令牌 GET /topic-anchor?room=1001 200
读写令牌 GET /topic-anchor?room=1001&quote={a} 200
读写令牌 GET /topic-anchor?room=1002 403
读写令牌 POST /topics "x" 400
读写令牌 POST /topics {"title":"没给群"} 400
读写令牌 POST /topics {"room":"1002","title":"别的群"} 403
读写令牌 POST /topics {"room":"1001","title":"令牌开的"} 200
读写令牌 PATCH /topics/{main} "x" 400
读写令牌 PATCH /topics/999 {"now":"x"} 404
读写令牌 PATCH /topics/{main} {"now":"令牌改"} 200
读写令牌 POST /topics/{main}/edits/999/revert 404
读写令牌 POST /topics/{main}/edits/1/revert 200
读写令牌 POST /topics/{main}/close "x" 400
读写令牌 POST /topics/999/close {"conclusion":"完"} 404
只读令牌 GET /topics?room=1001&format=json 200
只读令牌 GET /topics?room=1001&all=1&format=json 200
只读令牌 GET /topics?room=1001 200
只读令牌 GET /topics?room=1002&format=json 403
只读令牌 GET /topics/{main}?format=json 200
只读令牌 GET /topics/{main} 200
只读令牌 GET /topics/{main}?before={max}&limit=1&format=json 200
只读令牌 GET /topics/999?format=json 404
只读令牌 GET /topics/{other}?format=json 404
只读令牌 GET /topics/{main}/edits 200
只读令牌 GET /topic-anchor?room=1001 403
只读令牌 GET /topic-anchor?room=1001&quote={a} 403
只读令牌 GET /topic-anchor?room=1002 403
只读令牌 POST /topics "x" 400
只读令牌 POST /topics {"title":"没给群"} 400
只读令牌 POST /topics {"room":"1002","title":"别的群"} 403
只读令牌 POST /topics {"room":"1001","title":"令牌开的"} 403
只读令牌 PATCH /topics/{main} "x" 400
只读令牌 PATCH /topics/999 {"now":"x"} 404
只读令牌 PATCH /topics/{main} {"now":"令牌改"} 403
只读令牌 POST /topics/{main}/edits/999/revert 403
只读令牌 POST /topics/{main}/edits/1/revert 403
只读令牌 POST /topics/{main}/close "x" 400
只读令牌 POST /topics/999/close {"conclusion":"完"} 404
别群令牌 GET /topics?room=1001&format=json 403
别群令牌 GET /topics?room=1001&all=1&format=json 403
别群令牌 GET /topics?room=1001 403
别群令牌 GET /topics?room=1002&format=json 200
别群令牌 GET /topics/{main}?format=json 404
别群令牌 GET /topics/{main} 404
别群令牌 GET /topics/{main}?before={max}&limit=1&format=json 404
别群令牌 GET /topics/999?format=json 404
别群令牌 GET /topics/{other}?format=json 200
别群令牌 GET /topics/{main}/edits 404
别群令牌 GET /topic-anchor?room=1001 403
别群令牌 GET /topic-anchor?room=1001&quote={a} 403
别群令牌 GET /topic-anchor?room=1002 200
别群令牌 POST /topics "x" 400
别群令牌 POST /topics {"title":"没给群"} 400
别群令牌 POST /topics {"room":"1002","title":"别的群"} 200
别群令牌 POST /topics {"room":"1001","title":"令牌开的"} 403
别群令牌 PATCH /topics/{main} "x" 404
别群令牌 PATCH /topics/999 {"now":"x"} 404
别群令牌 PATCH /topics/{main} {"now":"令牌改"} 404
别群令牌 POST /topics/{main}/edits/999/revert 404
别群令牌 POST /topics/{main}/edits/1/revert 404
别群令牌 POST /topics/{main}/close "x" 404
别群令牌 POST /topics/999/close {"conclusion":"完"} 404
议题令牌 GET /topics?room=1001&format=json 200
议题令牌 GET /topics?room=1001&all=1&format=json 200
议题令牌 GET /topics?room=1001 200
议题令牌 GET /topics?room=1002&format=json 403
议题令牌 GET /topics/{main}?format=json 200
议题令牌 GET /topics/{main} 200
议题令牌 GET /topics/{main}?before={max}&limit=1&format=json 200
议题令牌 GET /topics/999?format=json 404
议题令牌 GET /topics/{other}?format=json 404
议题令牌 GET /topics/{main}/edits 200
议题令牌 GET /topic-anchor?room=1001 403
议题令牌 GET /topic-anchor?room=1001&quote={a} 403
议题令牌 GET /topic-anchor?room=1002 403
议题令牌 POST /topics "x" 400
议题令牌 POST /topics {"title":"没给群"} 400
议题令牌 POST /topics {"room":"1002","title":"别的群"} 403
议题令牌 POST /topics {"room":"1001","title":"令牌开的"} 403
议题令牌 PATCH /topics/{main} "x" 400
议题令牌 PATCH /topics/999 {"now":"x"} 404
议题令牌 PATCH /topics/{main} {"now":"令牌改"} 200
议题令牌 POST /topics/{main}/edits/999/revert 404
议题令牌 POST /topics/{main}/edits/1/revert 200
议题令牌 POST /topics/{main}/close "x" 400
议题令牌 POST /topics/999/close {"conclusion":"完"} 404
`.trim();
