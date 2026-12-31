import unittest

from sweep import grid, errors, choose


class SweepTests(unittest.TestCase):
    def test_grid(self):
        self.assertEqual(len(set(grid())), 27)
        self.assertIn((2, 5, 256), set(grid()))

    def test_word_errors(self):
        self.assertEqual(errors("Dua komputer.", "dua KOMPUTER"), 0)
        self.assertEqual(errors("dua komputer", "komputer baru"), 2)
        self.assertEqual(errors("tidak sama", ""), 2)

    def test_selection(self):
        self.assertEqual(choose([(2, 700, "a"), (1, 900, "b"), (1, 800, "c")]), "c")
