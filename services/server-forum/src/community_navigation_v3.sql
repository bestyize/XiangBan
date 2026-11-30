-- Keep the original read visibility when a retired board moves into an active one.
UPDATE topics t
SET category_id = CASE WHEN old.slug <> 'ideas-uncategorized'
                           AND (old.kind = 'uncategorized' OR old.slug LIKE '%-uncategorized')
                           AND EXISTS (SELECT 1 FROM topic_tags tt JOIN tags tag ON tag.id = tt.tag_id
                                       WHERE tt.topic_id = t.id AND lower(ltrim(tag.name, '#')) IN ('设计', '3d'))
                       THEN (SELECT id FROM categories WHERE slug = 'design')
                       ELSE old.destination_id END,
    visible_in_active_lists = t.visible_in_active_lists AND old.active,
    on_home = t.on_home AND old.on_home,
    pin_scope = CASE WHEN t.pin_scope = 'parent' THEN 'category' ELSE t.pin_scope END
FROM replaced_boards old WHERE t.category_id = old.id;

UPDATE editor_drafts d SET category_id = old.destination_id
FROM replaced_boards old WHERE d.category_id = old.id;

-- Redirects from earlier migrations must survive deletion of their previous target.
UPDATE category_redirects r SET category_id = old.destination_id
FROM replaced_boards old WHERE r.category_id = old.id;

INSERT INTO category_redirects (old_id, old_slug, category_id)
SELECT id, slug, destination_id FROM replaced_boards
ON CONFLICT (old_slug) DO UPDATE SET old_id = EXCLUDED.old_id, category_id = EXCLUDED.category_id;

-- Preserve any custom child boards and their content in place when removing parents.
UPDATE categories c SET parent_id = NULL
WHERE c.parent_id IN (SELECT id FROM replaced_boards)
   OR (c.parent_id IS NOT NULL AND c.section <> 'resources')
   OR EXISTS (SELECT 1 FROM categories parent WHERE parent.id = c.parent_id AND parent.section <> c.section);

DELETE FROM categories WHERE id IN (SELECT id FROM replaced_boards);

-- Fresh databases never run the historical board seed and its constraint migration.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conrelid = 'categories'::regclass AND conname = 'community_boards_without_parent') THEN
        ALTER TABLE categories ADD CONSTRAINT community_boards_without_parent
            CHECK (section = 'resources' OR parent_id IS NULL);
        ALTER TABLE categories ADD CONSTRAINT categories_id_section_key UNIQUE (id, section);
        ALTER TABLE categories ADD CONSTRAINT category_parent_in_section
            FOREIGN KEY (parent_id, section) REFERENCES categories (id, section) DEFERRABLE INITIALLY DEFERRED;
    END IF;
END $$;
