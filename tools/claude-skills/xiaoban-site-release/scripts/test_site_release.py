import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import site_release as ops


class SiteReleaseTest(unittest.TestCase):
    base = 'http://localhost:8080'

    def test_notice_conflict_and_local_preview_never_write(self):
        original = ops.new_item('notice', 'test')
        original.update(title='已保存标题', body='已保存正文', audience=['android'])
        with tempfile.TemporaryDirectory() as tmp, patch.object(ops, 'Manager') as manager:
            path = Path(tmp) / 'notice.json'
            path.write_text(json.dumps(dict(kind='notice', key='test', origin=self.base,
                                            expected=original, value=dict(original, body='编辑正文'))))
            result = ops.edit_file(self.base, path, 'publish', False)
            self.assertTrue(result['diff'])
            manager.assert_not_called()
            client = manager.return_value
            client.items.return_value = [dict(original, title='另一位编辑的标题')]
            with self.assertRaisesRegex(ValueError, '变更'):
                ops.edit_file(self.base, path, 'publish', True)
            client.json.assert_not_called()

    def test_public_release_readback_recognizes_superseded_platform(self):
        release = ops.new_item('release', '1.9.0')
        release.update(published=True, publishedAt='2020-01-01T00:00:00Z',
                       platforms={'android-arm64': {'url': 'https://example.com/1.9.apk'}})
        with patch.object(ops, 'Manager') as manager:
            client = manager.return_value
            client.base = self.base
            current = {'version': '1.10.0', 'url': 'https://example.com/1.10.apk'}
            client.json.return_value = {'downloads': {'android-arm64': current}}
            result = ops.public_status(client, 'release', release)
            self.assertEqual(result['current_downloads']['android-arm64'], current)
            current['version'] = '1.8.0'
            with self.assertRaisesRegex(ValueError, '公开下载'):
                ops.public_status(client, 'release', release)


if __name__ == '__main__':
    unittest.main()
