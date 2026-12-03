-- The launch edition uses the approved prototype topics with live vote totals.
INSERT INTO polls
    (id, source, author, poll_type, title, description, created_at, closes_at,
     pinned, blind_until_vote, allow_custom_option, require_auth, max_select)
VALUES
    ('workweek', 'official', '每日一议编辑部', 'single',
     '四天工作制但日均工时拉长到 10 小时，你会接受吗？',
     '每周多出一天假期，工作日的个人时间也会缩短。你会怎样选？',
     unixepoch(), unixepoch('+1 day'), 1, 1, 1, 0, 1),
    ('sim-card', 'community', '每日一议编辑部', 'pk',
     '手机取消实体 SIM 卡槽、全面改用 eSIM，你支持吗？',
     '换机、旅行、续航，你最在意哪一项？',
     unixepoch(), unixepoch('+7 days'), 0, 0, 0, 1, 1),
    ('daily-ai', 'community', '每日一议编辑部', 'multi',
     '你每天真正离不开的 AI 能力是哪几项？',
     '从你经常用到的功能里，最多选三项。',
     unixepoch(), unixepoch('+7 days'), 0, 1, 0, 0, 3);

INSERT INTO poll_options (id, poll_id, sort_order, label) VALUES
    ('week-four', 'workweek', 0, '选四天，每天十小时'),
    ('week-five', 'workweek', 1, '选五天，每天八小时'),
    ('week-flex', 'workweek', 2, '希望能自由选择'),
    ('sim-digital', 'sim-card', 0, '支持全面使用 eSIM'),
    ('sim-physical', 'sim-card', 1, '希望保留实体卡槽'),
    ('ai-code', 'daily-ai', 0, '写代码和排查错误'),
    ('ai-read', 'daily-ai', 1, '整理文档和会议纪要'),
    ('ai-translate', 'daily-ai', 2, '翻译和润色'),
    ('ai-research', 'daily-ai', 3, '搜索和核实资料');

INSERT INTO daily_editions (day, poll_id) VALUES (date('now', '+8 hours'), 'workweek');
