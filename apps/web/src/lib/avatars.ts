export const avatars = [
  { id: "black-stone", label: "黒い石" },
  { id: "white-stone", label: "白い石" },
  { id: "green-disc", label: "緑の円" },
  { id: "coral-stone", label: "珊瑚色の石" },
  { id: "shogi-confident", label: "得意げな将棋の駒" },
  { id: "shogi-smile", label: "笑顔の将棋の駒" },
] as const;

export function avatarSource(id: string) {
  const avatar = avatars.find((entry) => entry.id === id) ?? avatars[0];
  return `/avatars/v1/${avatar.id}.webp`;
}
