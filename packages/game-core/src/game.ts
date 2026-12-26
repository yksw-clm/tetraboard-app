/** 0 からの番号。色や方向などの呼び名は各ゲームが決める。 */
export type Seat = number;

/** 観戦者を null にしないのは、席 0 と取り違える書き方（!viewer など）を避けるため。 */
export type Viewer = Seat | "spectator";

/**
 * 記録に残り、あとから調べ直せないので、本人から見て違う出来事は分けておく。
 * "timeout" は持ち時間の部品だけが渡す。判定をサーバーに委ねるため、外から届いた値を withdraw に渡さない。
 */
export type WithdrawReason = "resigned" | "left" | "disconnected" | "timeout";

/** 規則の関数は、時刻と乱数をここからだけ受け取る。 */
export interface Context {
  /** UNIX ミリ秒。1つの対局の中で前より小さくならない。 */
  readonly now: number;
  /** 0 以上 1 未満。隠れた情報を推測されないよう、対局では予測できない乱数を渡す。 */
  readonly random: () => number;
}

/**
 * 今、操作を受け付ける席。
 * number は状態から決まり、記録を再生しても同じになる。
 * 席に求めることが変わったり、番がなくなったりしたら、その対局の同じ席で使った番号は再利用しない。
 * ほかの席が動いただけで、求めることが変わらないなら、変えない。
 * 番号はその席に送られるので、その席が知らないこと（隠れた操作の回数など）から作らない。
 */
export interface Turn {
  readonly seat: Seat;
  readonly number: number;
}

/**
 * 勝敗をともにする席の集まり。1人ずつ争うゲームでは1席ずつ。
 * rank は 1 + 自分より上の Side の数。同じ rank は引き分け。
 */
export interface Side {
  readonly seats: readonly Seat[];
  readonly rank: number;
}

/** reason は操作した本人に返る。本人が知らないことを、理由から分かるようにしない。 */
export type Decision<Event> =
  | { readonly ok: true; readonly events: readonly Event[] }
  | { readonly ok: false; readonly reason: string };

/**
 * state 以外は、JSON に通しても変わらない値に限る（undefined の項目、Date、Map などは不可）。
 * settings と event は保存され、形を変えたあとも過去の値が渡ってくる。
 */
export interface GameTypes {
  settings: unknown;
  state: unknown;
  action: unknown;
  event: unknown;
  view: unknown;
}

/**
 * どの関数も純粋で、引数を書き換えない。
 * プロパティではなくメソッドの書き方にしているのは、Game<個別の型> を、
 * 型を消した Game として、変換なしに1つの登録表へ入れるため。
 */
export interface Game<T extends GameTypes = GameTypes> {
  /** 外から来た設定。正しくなければ null。 */
  parseSettings(input: unknown): T["settings"] | null;
  /** この設定で始められる席の数。昇順で、空にしない。 */
  seatCounts(settings: T["settings"]): readonly number[];
  /** 過去の設定と席数に対する結果を保つ。変わりうる初期値は start の出来事に書く。 */
  initialState(settings: T["settings"], seatCount: number): T["state"];
  /** 配札や先手の抽選など、始まりの出来事。 */
  start(state: T["state"], context: Context): readonly T["event"][];

  /** 外から来た操作の形だけを見る。正しくなければ null。 */
  parseAction(input: unknown): T["action"] | null;
  /** turns にある席についてだけ呼ばれる。 */
  decide(
    state: T["state"],
    seat: Seat,
    action: T["action"],
    context: Context,
  ): Decision<T["event"]>;
  /** 番に関係なく、終局前ならいつでも呼ばれる。すでに抜けた席なら空を返す。 */
  withdraw(
    state: T["state"],
    seat: Seat,
    reason: WithdrawReason,
    context: Context,
  ): readonly T["event"][];
  /** 期限が来たときに呼ばれる。now は期限より遅いことがある。次の期限は now より後にする。 */
  expire(state: T["state"], context: Context): readonly T["event"][];

  /**
   * 出来事に書かれた事実を当てはめる。あとで直すかもしれない規則の判断はしない。
   * 過去の出来事に対する結果は変えない。知らない出来事は、無視せず例外にする。
   */
  apply(state: T["state"], event: T["event"]): T["state"];

  turns(state: T["state"]): readonly Turn[];
  /** 次に時間で何かが起きる時刻（UNIX ミリ秒）。 */
  deadline(state: T["state"]): number | null;
  /** 終局の出来事に書いた結果を返す。すべての席が、ちょうど1つの Side に入る。 */
  outcome(state: T["state"]): readonly Side[] | null;
  /** その人が知ってよいことだけを返す。操作を選ぶのに要る情報は、過去の経過も含めて入れる。 */
  view(state: T["state"], viewer: Viewer): T["view"];
}

/** state を受け取らせないことで、隠れた情報を使えなくする。null は「何もしない」。 */
export type ChooseAction<T extends GameTypes> = (
  view: T["view"],
  seat: Seat,
  random: () => number,
) => T["action"] | null;
