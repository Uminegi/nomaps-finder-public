# NoMaps Finder

**NoMaps 2026のプログラムを、興味や空き時間から探す非公式チャット型検索・推薦サービス。**

GitHubリポジトリ名：`nomaps-finder`  
仕様基準日：2026-09-09  
文書版：0.1

> 本リポジトリのアプリはNoMaps公式とは独立して制作する。詳細確認・申し込みは公式ページへ委ねる。サイドイベントはv1の検索対象外。

## 現在の状態

この文書セットは、実装前に合意した要件と設計を固定するためのもの。アプリ実装、package.json、lockfile、migration、秘密情報は含めていない。

ローカル環境・クラウドアカウントは会話上で準備を進めたが、この文書の存在を接続・課金・デプロイの成功証明にはしない。実サービスの動作試験は初期化後に行う。

既存リポジトリへ配置する場合、READMEは既存内容と比較して統合する。.gitignoreを上書きしない。

## 何を作るか

利用者は「9/25の15時以降でAI関連」「交流会以外がいい」などと会話で条件を伝える。サービスは条件に合うプログラムを選び、イベントごとのカードで返す。

カードには公式カテゴリ、イベント形式、タイトル、開始・終了時刻、会場、事前生成の短い概要、キーワード、参加条件・料金、今回の推薦理由、「詳細」「Googleカレンダーに追加」を表示する。

UIは最初から作り込みすぎず、検索・DB・LLM処理から分離する。Adminのプレビューと公開画面は同じカード部品を使う。

## 最初に読むもの

| 文書 | 役割 |
|---|---|
| [AGENTS.md](AGENTS.md) | AI実装エージェント・開発者のルール |
| [docs/requirements.md](docs/requirements.md) | 目的、対象範囲、各機能、UI方針、受入条件 |
| [docs/architecture.md](docs/architecture.md) | 3アプリ、技術、依存方向、処理・配備・安全境界 |
| [docs/data-model.md](docs/data-model.md) | 公式値・生成値・手動修正、公開投影、索引、更新契約 |
| [docs/scraping-spec.md](docs/scraping-spec.md) | 確認済みHTML、抽出方法、未確認の形式、fixtureテスト |

この5文書とREADMEが今回の基準文書。独立したUI設計書はまだ作らない。General Knowledgeの本文も、公式情報を精査してから別途作成する。

## 文書の確度

- **確定方針**：会話の最終決定を採用したもの。
- **設計補足／暫定値**：実装を進めるために具体化した初期案。
- **未確定・要検証**：実データや所有者の確認が必要なもの。

以前の会話で出た具体的なモデル名、パッチバージョン、無料枠、費用上限の説明を無条件に引き継がない。コードに固定する値は採用時の公式情報と実環境で確認する。

## 構成

```text
nomaps-finder/
├─ apps/
│  ├─ updater/                  自動取得・事前生成・索引更新
│  │  └─ tests/
│  │     └─ fixtures/
│  │        ├─ conference-24a1500.html
│  │        └─ meetup-260925.html
│  ├─ admin/                    管理画面
│  └─ web/                      一般利用者向けチャット
├─ packages/
│  ├─ domain/                   共通型・純粋なルール
│  ├─ db/                       schema・migration・query
│  ├─ ai/                       LLM/Embeddingアダプター・prompt
│  ├─ search/                   検索オーケストレーション・Hybrid Ranking
│  └─ ui/                       共有EventCard等
├─ docs/
│  ├─ requirements.md
│  ├─ architecture.md
│  ├─ data-model.md
│  └─ scraping-spec.md
├─ general/                     後でレビュー済み一般知識を配置
├─ AGENTS.md
├─ README.md
└─ .gitignore                   既存ファイルを利用。セットには含まない
```

空フォルダはGitの管理対象にならない。必要なファイルを作成した時点でGitへ追加する。空フォルダを維持するためだけに大量の仮ファイルを作る必要はない。

## 使用技術

| 部分 | 技術 |
|---|---|
| 共通 | TypeScript、pnpm workspace |
| Updater | Node.js、Cheerio、Zod、Drizzle、AI SDK、Trigger.dev |
| Admin | Next.js、React、Supabase Auth、Drizzle、共有UI |
| Public | Next.js、React、Drizzle、AI SDK、sessionStorage |
| 共通DB | Supabase PostgreSQL + pgvector |
| AI | 初期候補はOpenAI API。Anthropic等へ交換可能な境界 |
| Webの配備 | VercelにPublicとAdminを別プロジェクトとして配置 |
| 管理UI部品 | shadcn/uiを候補として利用 |

Node.jsは会話で選択した24 LTS系を基準とする。各サービスで利用できる実バージョンは初期化時に照合する。Turborepoや特定テストランナーは必須として追加しない。

## 絶対に変えない中心方針

### 公式情報を勝手に作らない

タイトル、日時、会場、料金、参加条件、URLは生成AIに推定させない。公式のスケジュールをそのまま使用し、Meet Upだけ本文の本編開始時刻へ補正することもしない。

### 原文・生成・手動を分離する

原文を残し、短い概要等は事前生成する。再取得のたびに同じ概要を書き直さない。手動修正はoverrideとして残す。

### 取得と公開利用を分離する

Publicのリクエストでクロールしない。Updater、Admin、Publicの3アプリで共有データを使う。

### 作りすぎない

MCP、参加者ログイン、恒久プロフィール、独自予定表、お気に入り、経路最適化、サイドイベント対応、申し込み・決済処理はv1で作らない。

## 提供されたHTML

今回の根拠として、ユーザー提供の2ファイルをfixtureとして同梱している。公開サイトの現時点のスナップショットであると主張するものではない。

- [Conference fixture](apps/updater/tests/fixtures/conference-24a1500.html)
- [Meet Up fixture](apps/updater/tests/fixtures/meetup-260925.html)

ファイルは外部scriptを含むため、テキスト解析用として扱う。アプリの公開用ディレクトリへ配置しない。原本の行番号とハッシュはscraping-specに記載してある。

確認した重要点は、日時の表示用ddが空で、隣接するJavaScript呼出の引数に値があること。本体以外に関連プログラムの同じclassが複数存在すること。詳細料金は専用タグでなく本文の場合があること。

## まだ未検証の事項

公式一覧からの全URL列挙・カテゴリの対応、展示／参加型／複数日形式、全参加料金ルールは未検証。詳細は各仕様書を参照する。

これらの未検証を理由に全実装を止める必要はない。確認済みのfixture解析、共通型、仮カード、mock AI、管理画面の骨格から進める。ただし未検証の値を推測で公開しない。

## 次の実装工程

1. この文書セットを所有者が確認し、仕様の基準版としてGitで管理する。
2. エージェントに全仕様書を明示して読ませ、矛盾と実装順序だけを先に確認する。
3. 承認後、workspaceと3アプリ・共有パッケージを初期化する。
4. fixtureテストとデータ契約を先に実装する。
5. DB、Updater、Admin、Publicを段階的につなぐ。
6. 実データ・セキュリティ・費用制御を確認してから公開する。

AGENTS.mdをツールが自動で読むかどうかに依存せず、最初の指示で読む文書を明示する。

## データベース・マイグレーション運用ルール（正本）

本リポジトリでは、Drizzle migration files と `drizzle.__drizzle_migrations` による tracking 管理を正本運用とする。一時的な個別 DDL 実行スクリプト（`apply-migration-XXXX.ts` 等）で DDL のみを直接流し、tracking table を更新しない運用は禁止する。

### 正規手順
1. **Schema 変更**: `packages/db/src/schema/*.ts` を編集
2. **Migration ファイル生成**: `pnpm --filter @nomaps/db exec drizzle-kit generate`
3. **Migration Review**: 生成された SQL ファイル（`packages/db/drizzle/*.sql`）および `journal.json` をレビュー
4. **Drizzle 正規 Migration 適用**: Drizzle公式 migrator（`readMigrationFiles` + `drizzle-orm/migrator`）を用いて適用
5. **Tracking 確認**: Supabase DB の `drizzle.__drizzle_migrations` にハッシュと `created_at`（folderMillis）が正しく同期されたことを確認

### pgvector 拡張機能の前提条件（Prerequisite）
- 本プロジェクトの baseline migration（`0000_big_jack_murdock.sql`）は、セキュリティ方針および権限制約に基づき、SQL 内部で `CREATE EXTENSION vector;` を直接実行しない構造になっている。
- 新規環境（新しい Supabase プロジェクトやローカル PostgreSQL）のセットアップ時は、**Drizzle migration を適用する前に、データベース側で `vector` extension（pgvector 0.8.2以上）をあらかじめ有効化しておくこと**（Supabase Dashboard の Extensions 設定、または特権ロールによる `CREATE EXTENSION IF NOT EXISTS vector;` の事前実行）。


## コマンドと環境変数

現時点ではアプリを初期化していないため、実行可能な開発・ビルドコマンドを本書に捏造して記載しない。初期化時に、install、dev、typecheck、lint、test、build、migration等の実コマンドと実施結果を追記する。

秘密値はGit、仕様書、チャットへ記載しない。変数名の設計はarchitecture.mdに記載している。`.env.example`は実装時に作り、値ではなく必要なキー名と説明を置く。

APIキーの作成成功と、課金を伴うLLM／Embeddingの利用成功は別々に確認する。

## 引継ぎに向けた方針

コード・migration・prompt・確認済み一般知識をリポジトリに残す。DBやAuthの移行、クラウドの所有権、秘密のローテーションは別の運用作業として扱う。

LLM提供元変更とEmbedding提供元変更を分離する。Embedding変更時には索引を再構築する。特定個人の鍵・メールアドレス・アカウントをソースコードへ埋め込まない。

公開・譲渡の段階で、クラウドプランの用途、ライセンス、fixtureや公式情報の再配布範囲を確認する。これらは現時点で法的に確認済みという扱いではない。
