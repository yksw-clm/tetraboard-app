import type { Side, Viewer } from "@tetraboard/game-core";
import type { Profile } from "./profile.ts";

export interface CreateRoom {
  readonly game: string;
  readonly settings: unknown;
  readonly seatCount: number;
}

/**
 * 接続したらすぐ enter を送る。入室前にルームが消えると切断通知が届かないことが
 * あるため、しばらく応答がなければつなぎ直す。
 * 接続中は対局の有無にかかわらず20秒ごとに文字列 ping を送り、
 * pong が返らない場合や、合図の途絶を示す 4408 で閉じた場合はつなぎ直す。
 */
export type ClientMessage =
  | { readonly type: "enter" }
  /**
   * 参加を押すたびに、プロフィールを保存してつなぎ直してから1回だけ送る。
   * 名前とアイコンはつないだ時点のものになる。
   * removals は、つなぎ直す前の、押したときの画面にあった値を送る。
   * 押したあとに席を外されていれば "seat_changed" で断る。着席済みなら何も起きない。
   */
  | { readonly type: "sit"; readonly removals: number }
  /** 画面に出ていた設定の版と自分の着席番号を送り、別の設定や、座り直した席への同意にしない。 */
  | {
      readonly type: "ready";
      readonly settingsVersion: number;
      readonly memberId: number;
    }
  | { readonly type: "unready" }
  | { readonly type: "changeSettings"; readonly settings: unknown }
  | { readonly type: "remove"; readonly memberId: number }
  | { readonly type: "act"; readonly turn: number; readonly action: unknown }
  | { readonly type: "resign" }
  /**
   * started は、頼んだときの画面に対局があったか（終局後も true）。
   * "started" で断られたら、負けになると本人に確かめてから送り直す。
   */
  | { readonly type: "leave"; readonly started: boolean };

export type ServerMessage =
  | Snapshot
  | { readonly type: "rejected"; readonly request: ClientMessage["type"]; readonly reason: string };

export interface Snapshot {
  readonly type: "snapshot";
  /** 端末の時刻との差を補うためのサーバー時刻。表示中の時計の開始時刻を下回らない。 */
  readonly now: number;
  readonly game: string;
  readonly settings: unknown;
  readonly seatCount: number;
  readonly settingsVersion: number;
  /** ホストが席から人を外した回数。sit に添える。 */
  readonly removals: number;
  /** 秒読みの終了時刻。過ぎてもサーバーから対局が届くまで待つ。 */
  readonly startsAt: number | null;
  readonly players: readonly PlayerView[];
  readonly you: Viewer;
  readonly match: {
    readonly view: unknown;
    readonly turn: number | null;
    readonly outcome: readonly Side[] | null;
  } | null;
}

export interface PlayerView {
  /** 着席ごとの番号。席順が変わっても同じ人を指せる。 */
  readonly memberId: number;
  readonly host: boolean;
  readonly ready: boolean;
  readonly profile: Profile;
  /** 退室済みの席は、本人が見に戻っても false。 */
  readonly connected: boolean;
  readonly left: boolean;
  /** 戻らなければ退室とみなす時刻。過ぎてもサーバーの結果を待つ。 */
  readonly leavesAt: number | null;
}
