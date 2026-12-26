# 将棋

先手は席0。先手の抽選は、ほかのゲームと同じく部屋の席の割り当てで行う。

[日本将棋連盟の対局規則](https://www.shogi.or.jp/match/taikyoku_rules/)との違いとして、通常の千日手は指し直さず引き分けで終える。両者が連続王手した千日手も引き分けとする。反則の着手は断り、対局と時計はそのまま進む。王手を受けていなくても指せる手がない側は負けとなる。

終局理由は出来事に保存する。同じ盤面と順位でも、千日手、手数上限、離脱などを区別して表示できるようにするため。合法手は盤面と持ち駒から計算できるので、配信する局面には重ねて入れない。盤の計算は、別のゲームでも使う段階で共通化する。

合法手の数を検査する perft には、公開テストの数値だけを引用した。出典は [python-shogi](https://github.com/gunyarakun/python-shogi/blob/master/tests/perft_test.py) と [Fairy-Stockfish](https://github.com/fairy-stockfish/Fairy-Stockfish/blob/master/tests/perft.sh)。
