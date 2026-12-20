"""Regression checks for final composition layers."""
import base64
import unittest

from yanhu import media, studio_export


class FilmLayers(unittest.TestCase):
    def test_half_open_caption_boundaries(self):
        self.assertEqual(studio_export._caption_crop([[13, 24], [24, 44]], 360),
                         "1*between(n,13,23)+2*between(n,24,43)")

    def test_invalid_caption_ranges(self):
        for ranges in ([], [[0, 361]], [[1, 1]], [[0, 4], [3, 7]], [[False, 2]],
                       [[0, 1.5]], [[0, "1"]], [[0, 1]] * 121):
            with self.subTest(ranges=ranges), self.assertRaises(media.MediaError):
                studio_export._caption_crop(ranges, 360)

    def test_wrong_layer_size(self):
        with self.assertRaises(media.MediaError):
            studio_export._read_layer(base64.b64encode(b"wrong").decode(), 1080, 1920)

