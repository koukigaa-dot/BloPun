# BloPun — Online Block Puncher

TypeScript + Vite + Three.js + WebRTC（P2P）＋ **Cloudflare Workers（Static Assets + Durable Objects）** で構築した、オンライン1対1対戦対応の3Dロボット格闘アクションゲームです。

## 主な機能
- **ワンアクション操作（PCマウス / スマホタッチ両対応）**：長押しでチャージ、左右ドラッグで回避＆狙い（相手の右腕 / 顔面 / 相手の左腕）、離してパンチ（PCは `A`/`D` 回避・`Space` パンチにも対応）
- **部位破壊 & KOスローモーション**：左右の腕パーツを破壊するとその腕が使えなくなり、両腕破壊でスタン＆一定時間後に応急素手パーツが展開。顔面HPを0にするとKOスローモーション＆ダイナミックカメラ演出！
- **対人戦ジャストドッジ**：着弾直前の回避で両者スローモーション化＋回避成功側だけ高速移動＆1.55倍威力のカウンターパンチ！
- **腕パーツカスタマイズ（全6種 × 左右自由装備 × 6カラーテーマ）**：ブロックフィスト / カーブフック / メガハンマー / エネルギーソード / シールドアーム / スプリングパンチ
- **ルームIDオンライン対戦（WebRTC P2P ＋ 自動WSフォールバック）**：6桁のルームID・招待URL（`?room=XXXXXX`）で即座に1対1対戦。厳格なNAT環境では Cloudflare Durable Object WebSocket 中継へ自動フォールバック。
- **CPU対戦モード**：Easy / Normal / Hard の3難易度でソロ練習可能。

## ローカルでの起動方法

```bash
npm install
npm run dev
```

ブラウザで表示されたURL（デフォルト `http://localhost:5173`）を **2つのタブ** で開くと、そのままルームIDを作ってオンライン対戦をテストできます。

## テスト・ビルド

```bash
npm run typecheck
npm test
npm run build
```

## Cloudflare Workers へのデプロイ

```bash
npx wrangler login
npm run deploy
```

フロントエンド（Workers Static Assets）とシグナリング用 Durable Object（SQLiteバックエンド / 無料プラン対応）が1つの Worker としてデプロイされます。
