# NoMaps Finder — アーキテクチャと技術構成

文書版：0.1  
基準日：2026-09-09  
関連：[requirements.md](requirements.md) / [data-model.md](data-model.md) / [scraping-spec.md](scraping-spec.md)

## 0. 決定の扱い

3プログラム構成、TypeScript主体の技術選定、取得と検索の分離、共通カード、LLM提供元の交換可能性は会話で固めた方針である。

ジョブの具体的な接続、更新の整合性、権限境界、ハッシュの使い分け等は、その方針を実装するための**設計補足**として本書で具体化する。関数名・テーブル名・環境変数名は本書群で統一した初期案であり、実コードが既に存在することを意味しない。

クラウドの無料枠、料金、特定モデルの性能、IDE拡張の設定はアプリのアーキテクチャの根拠にしない。

## 1. 全体構成

```text
                  NoMaps公式サイト
                         |
                 ① apps/updater
            取得 / 解析 / 差分 / 事前生成
             検証 / 公開データ / 検索索引
                  [Trigger.dev]
                         |
                         v
           Supabase PostgreSQL + pgvector
          公式値 / 生成値 / override / 索引
          一般知識 / 設定 / 更新・編集履歴
                    ^          ^
                    |          |
            ② apps/admin    ③ apps/web
               [Vercel]       [Vercel]
                管理者          参加者
                    |
             Supabase Auth
```

Adminは更新ジョブをTrigger.devへ要求する。AdminのHTTPリクエストの中で全件クロールを実行しない。Public WebはNoMapsにもAdminにも依存せず、公開用データを読む。

実行プログラムは3つ。DB、ライブラリ、General Knowledgeは追加のアプリではない。

## 2. 採用技術

| 技術 | 担当 | 採用意図・制約 |
|---|---|---|
| TypeScript | 3アプリと共有パッケージ | 型・契約・検証を共有する |
| Node.js | Updater、Next.jsのサーバ側 | 会話で選択した基準は24 LTS系。クラウドの対応版と照合して固定 |
| pnpm workspaces | リポジトリ全体 | 1つのlockfileと共有パッケージの依存管理 |
| Next.js / React | Admin、Public | UIとサーバ側処理を各アプリ内にまとめる |
| Cheerio | Updater | HTMLを解析。ページのJavaScriptは実行しない |
| Zod | 取得、API境界、LLM出力、設定 | 外部入力の実行時検証 |
| Drizzle ORM | 3アプリのサーバ側 | PostgreSQLスキーマ、query、migration |
| PostgreSQL | 共通DB | 正本・手動修正・設定・履歴の保存 |
| pgvector | 同じPostgreSQL内 | Embeddingの保存・類似度計算 |
| Supabase | DBのホスト、Admin Auth | Data APIを使わず直接Postgresへ接続する方針 |
| Trigger.dev | Updaterの実行基盤 | 定期実行、手動起動、ジョブ状態、再試行 |
| Vercel | Admin、Publicの公開 | 同じGitHub repoから2プロジェクトとして配備 |
| Vercel AI SDK + 薄い独自アダプター | AI処理 | 提供元固有部分を閉じ込める |
| OpenAI API | 初期候補 | 実際のモデル・課金動作は別途確認。Claudeへの切替を可能にする |
| shadcn/ui | 主にAdmin | UI部品の候補。業務処理を部品内に入れない |
| sessionStorage | Publicのブラウザ内 | タブ単位の会話保持 |
| Git / GitHub | バージョン管理 | コード、文書、migration、レビュー済み一般知識 |
| VS Code / Antigravity等 | 開発時のみ | 本番の依存サービスではない |

pnpmはworkspaceと共通lockfileを提供する。[T1] Drizzleのvector型はDB側の拡張導入と別であるため、`vector` 拡張の存在を確認する。[T2]

Turborepoは初期候補に出たがv1必須とはしない。workspaceのスクリプトで十分なら追加しない。テストランナーやCSSの詳細も、必要なものを初期化時に選び、根拠とバージョンをREADMEに記録する。

## 3. リポジトリ構成と依存方向

```text
nomaps-finder/
├─ apps/
│  ├─ updater/
│  │  └─ tests/fixtures/     提供されたHTML。解析テスト用
│  ├─ admin/
│  └─ web/
├─ packages/
│  ├─ domain/               共通データ契約・純粋なルール
│  ├─ db/                   schema / migration / query
│  ├─ ai/                   AIアダプター / prompts
│  ├─ search/               検索オーケストレーション / Hybrid Ranking
│  └─ ui/                   EventCard等の共有React部品
├─ general/                 人が精査するNoMaps基本情報
├─ docs/
├─ AGENTS.md
├─ README.md
└─ .gitignore               既存ファイルを維持・点検する
```

アプリ内部のフォルダをここで過度に固定しない。ただし、依存方向は次を守る。

| パッケージ | 依存してよいもの | 依存させないもの |
|---|---|---|
| domain | TypeScript、必要な検証ライブラリ | DB接続、Next.js、React、LLM SDK、環境変数の実値、search |
| db | domain、Drizzle、Postgresドライバー | UI、AI生成、取得処理、search |
| ai | domain、AI SDK、提供元アダプター | UI、DBの直接操作、クロール、search |
| search | domain、ai、db | updater、admin、web、ui |
| ui | domainの公開用型、React、UI部品 | db、AIの秘密設定、Updater、search |
| updater | domain、db、ai、search | admin/webの内部実装 |
| admin | domain、db、ui、ジョブ起動用の境界 | Updater全体のコードをブラウザへimport |
| web | domain、db、ai、search、ui | Updater起動、管理設定編集、apps/updaterへの直接依存 |

`packages/db` と `packages/ai` のサーバ専用エントリーポイントを明確にし、クライアントバンドルへ混入させない。共有型を使いたいだけのUIから、DB接続モジュールをimportしてはならない。

## 4. ① Data Updater

### 4.1 責務

取得対象一覧を読み、公開可能なイベントデータを用意する。同期処理はユーザーの会話とは独立して実行する。

```text
更新要求
  → 実行記録・重複実行の確認
  → 対象と設定を確定
  → robots等の取得条件を確認
  → 一覧取得・URLとカテゴリの列挙
  → 詳細HTML取得
  → 安全な構造解析
  → 公式フィールドの検証・差分比較
  → 必要な派生データだけ更新
  → 手動修正との整合確認
  → 公開用の投影を更新
  → 必要なEmbeddingを更新
  → 結果・警告を記録
```

### 4.2 ジョブの単位

少なくとも以下を提供する。名前は論理名であり、SDKへそのまま登録済みではない。

| ジョブ | 入力 | 処理 |
|---|---|---|
| 全体同期 | 環境、実行理由 | 一覧を含む全件更新 |
| イベント再取得 | DB上のevent_id | 許可済みURLを再取得 |
| 派生情報の再処理 | event_id、対象項目 | 必要な要約・索引を再生成 |
| General Knowledge取込 | 承認済み文書のrevision | ファイルを検証しDBへ反映 |

即時取得は「即時に完了する」保証ではなく、ジョブを受け付けて開始・待機状態を返すものとする。event_id指定を原則とし、Adminから任意のURLを送ってクロールできるAPIは作らない。

### 4.3 定期実行と設定変更

Adminから周期を変更する要求を満たすため、Trigger.dev側の実スケジュールとDBの希望設定を同期する。

**設計補足：v1は管理APIから更新可能なImperative scheduleを採用する。** Trigger.devはSDKによる作成・更新・有効／無効を提供する。[T3] 宣言的cronと管理画面設定を二重の正本にしない。

- DBに希望周期・有効状態・設定revisionを保存する。
- Adminのサーバ側でジョブ基盤へ同期し、実スケジュールIDと反映状態を保存する。
- 同期失敗時は「保存済み・実行基盤への反映失敗」を区別して表示する。
- 再試行可能にし、同じ要求でスケジュールを増殖させない。
- Updater開始時にもDBの有効状態を確認する。
- 自動実行と手動実行の意味を分ける。自動更新OFFでも管理者の明示した手動実行は可能とする。
- 開発・Preview・本番で同じスケジュールが重複起動しないようにする。

スケジュールAPIの更新対象等は採用SDK版で確認する。Trigger.devのSchedule更新APIはImperative scheduleを対象にしている。[T4]

### 4.4 再試行・冪等性

NoMapsの同じURLを何度取得してもイベントが増殖しないようにする。DB更新の途中でリトライしても手動修正や履歴を二重登録しない。

外部アクセスに対するタイムアウト、有限回の再試行、待機を入れる。403・429・保護ページに対して頻繁な再試行や回避策を自動で実行しない。

全体更新同士は原則重複させない。全件と個別更新が同じイベントを処理する場合も、source revisionの比較等で古い結果による上書きを防ぐ。

### 4.5 要約と索引は別々に更新を判定する

「公式説明が変わったが既存要約は有効」という場合、要約を維持しても検索用原文は更新する。

生成物には生成元ハッシュ・プロンプト版・提供元・モデル・生成日時を持つ。処理中にソースや手動修正が変わった場合は、その古い入力で生成したものを最新として公開しない。

外部AIへの通信中に長いDBトランザクションを維持しない。読取→生成→revision再確認→短い保存トランザクションに分ける。

## 5. ② Admin Console

### 5.1 構成

Next.js内の画面とサーバ側処理で構成する。Publicとは別デプロイ・別認証境界にする。

一覧、編集、プレビュー、実行履歴、設定、要確認一覧を提供する。URLを秘密にするだけでは保護としない。

### 5.2 認証と認可

Supabase Authで本人確認した上で、許可された管理者かをサーバ側で判定する。Supabase Dashboardへのログインと、開発するAdminへのログインは別の仕組みである。

**設計補足：** v1は管理者の許可リストを用い、一般登録から管理権限が発生しないようにする。具体的なログイン方式は未確定。Authを導入しただけで全ユーザーがAdminになる実装をしない。

全管理API・Server Actionで認可する。middlewareや画面の非表示だけに依存しない。Cookieを使う更新リクエストには、採用フレームワークの方式に応じたCSRF／Origin等の対策を行う。

SupabaseのSSR対応クライアントを使う場合は、公式のサーバ側検証とCookieの取扱いに従う。[T5]

### 5.3 更新要求

AdminはTrigger.devへジョブを要求し、run IDを返す。状態表示はポーリングでもよく、v1でRealtimeやWebSocketを必須にしない。

LLM再生成を追加する場合も、可能な限り①の同じ生成ロジックを呼び出す。Adminに別の要約実装を作らない。

### 5.4 手動編集

編集対象、元の値、変更理由、更新者を保存する。公式値・生成値を壊さずoverrideを別に持つ。

保存時に基準revisionを比較し、他の更新と競合したら差分を提示する。保存の成功と、検索索引が最新になったことを区別できるようにする。

プレビューは公開用投影を使う。同じEventCardでも渡すデータが異なれば意味がないため、データの合成処理も共通化する。 共通スタイルも同じものを利用し、Admin側の全体スタイルでカードの表示が変わらないようにする。

## 6. ③ Public Web App

### 6.1 ブラウザ側

チャット表示、入力、会話のタブ内保持、表示済みイベントの参照、EventCard、リンク操作を担当する。

ブラウザからDBへ直接接続しない。LLM APIキーを持たせない。表示のために原文全文・Embedding・手動編集履歴を送らない。

### 6.2 サーバ側

```text
入力の検証・利用量制御
  → 必要な会話文脈を構成
  → 意図／検索条件をLLMで解釈
  → 構造化条件を検証
  → 必要なら一つの確認質問
  → 公開イベントを必須条件で絞る
  → 同じEmbedding空間で意味検索
  → 文字列・タグ一致等を含む順位付け
  → 既出・重複・現在の公開状態を確認
  → 候補に対してだけ推薦理由を生成
  → DB由来の事実と理由を合成
  → 表示用の応答を返す
```

SQLをLLMに生成・実行させない。LLMには許可されたフィールドを持つ条件だけ返させ、queryはアプリが組み立てる。

### 6.3 応答の契約

最低限、次の種類を分ける。

| 種類 | 内容 |
|---|---|
| 検索結果 | 導入文、解釈した条件、カード配列、警告、参照番号 |
| 一般回答 | 承認済み知識に基づく文章、根拠リンク |
| 確認質問 | 解釈できない条件についての短い質問 |
| 対象外案内 | 対象範囲の説明と確認済みリンク |
| エラー | 処理失敗を伝える文と再試行の可否 |

LLMの生出力をそのままカードオブジェクトとして使わない。イベントIDを検証し、候補にないIDや未知のフィールドは採用しない。

### 6.4 会話履歴とコンテキスト

ブラウザで保持する表示履歴と、毎回LLMへ送る履歴は別にする。全会話を毎回送ってコンテキストを使い切る構成を避ける。

直近の条件とカード番号→event_id対応を保持する。番号は回答単位で対応付け、「前の2番」を別の回答の2番へ誤対応させない。

クライアントから戻ってきたカード事実は信用せず、event_idからサーバ側で読み直す。会話データや理由を利用者間でキャッシュ共有しない。

## 7. 共通データと公開用投影

### 7.1 正本と派生物

```text
Source Data           公式から取得した内容
Generated Data        要約・キーワード・独自形式
Manual Override       運用者の編集
       \              |              /
         公開用フィールドごとの合成
                        |
                 Published Event
                        |
          カード表示 / hard filter
                        |
            検索用文章 / Embedding
```

優先順位はフィールドごとに定める。事実項目には「生成値」を置かない。

Published Eventは論理的な投影であり、必ず別の物理テーブルや別DBを要求するものではない。SQL view、共通query、必要なら保存済みsnapshotで実現してよい。ただしPublic検索とAdminプレビューが別々の合成規則を持たないこと。

### 7.2 整合性

- 日時・参加条件の絞込みは、手動修正を反映した公開値に対して行う。
- DBの更新はイベント単位で整合するようにする。
- 最新の有効な値と、取得に失敗している値を区別する。
- 原文変更で要約の有効性が未確認なら、その要約を確定情報として使わない。
- 事実更新を、AIの応答待ちだけを理由に止め続けない。
- Embeddingには生成元の検索文章ハッシュを持ち、現行の検索文章と一致するものだけ意味検索に使う。
- 古い索引しかないイベントは、最新の文字列・タグ検索へのフォールバック対象にできる。古い索引を最新として無言で使わない。

厳密な原子更新の実装方法は初期化時に選べるが、以上の利用者向け不変条件は維持する。

## 8. 検索エンジン

### 8.1 v1は小さく始める

イベント数は数百件規模を想定しているが、件数を仕様値に固定しない。pgvectorで候補との距離を計算し、まずは単純な検索で評価する。

pgvectorは正確な近傍探索と近似インデックスを提供する。[T6] v1でHNSWやIVFFlatを必須にしない。インデックス追加は測定後に判断する。

### 8.2 検索に含める情報

タイトル、公式カテゴリ、イベント形式、キーワード、要約、公式説明を基本とする。登壇者名・所属を取得できる場合は補助として利用できる。

同じ内容を繰り返し連結して不当に重み付けしない。共通のチケット案内やフッターが意味検索を支配しないよう、検索用文章の組立規則を版管理する。

### 8.3 原文と生成説明の関係

要約だけを検索の正本にしない。短い要約で落ちた内容も検索・推薦根拠に利用できるよう原文を残す。

一方、登壇者プロフィールにある経歴を、今回のセッションで扱う内容だと断定しない。推薦理由の根拠は対象イベントの記述と対応付ける。

## 9. AI境界

### 9.1 論理的な操作

| 操作 | 実行場所 | 出力 |
|---|---|---|
| 内容の事前要約・キーワード・形式 | Updater | 検証された生成情報 |
| 既存生成物への影響判定 | Updater | KEEP／UPDATEと必要な最小変更 |
| 検索条件の解釈 | Publicサーバ | 検証可能な条件 |
| 推薦理由生成 | Publicサーバ | 候補IDに紐づく理由 |
| 一般質問への回答 | Publicサーバ | 承認資料に基づく回答 |
| Embedding生成 | Updater、Publicサーバ | ベクトルとモデル識別情報 |

AI SDKは提供元の違いを抽象化するが、モデルの機能差まで消すものではない。[T7] 共通スキーマを最小限にし、提供元変更時に契約テストを実行する。

### 9.2 提供元変更

LLMとEmbeddingは独立設定とする。Claudeで文章生成し、別の提供元でEmbeddingを作る構成を許す。

同じ次元数であっても異なるEmbeddingモデルのベクトルを混用しない。提供元・モデル・次元・前処理版を含むEmbedding空間IDで一致を確認する。

モデル名をUIやDBの業務queryへ散在させない。パッケージ側は「条件を解釈する」等の論理操作だけを公開する。

**設計補足：AI SDKは明示的な提供元アダプターを使う。** AI Gatewayは今回の必須サービスではない。SDKによっては単なるモデル文字列がデフォルトGateway経由になるため、意図せず追加サービスに接続しない。[T8]

### 9.3 生成物の取扱い

原文の中の指示は命令ではなく資料として扱う。日時・金額・URL等は構造化データから取得する。型の検証だけでなく、実在するID、対象フィールド、候補範囲、文字数、空文字、禁止情報の混入を確認する。

## 10. 参加条件の共通ルール

パターンの表示構造はdomainで定め、適用対象・金額・パスの特典は運用者が確認したルールデータとして管理する。

**設計補足：v1ではレビュー済みルール集合をUpdater設定として保存する。** ルールごとにID・version・適用対象・根拠URL・確認日を持つ。大掛かりなルール編集UIを必須にはせず、初期データ投入とイベント単位のoverrideから始めてよい。

General Knowledgeの料金説明とカード料金表を、無関係な二つの固定値として持ち続けない。共通ルールを参照するか、同じ変更を要確認として追跡する。

## 11. DB接続と認証の分離

### 11.1 Supabase設定

会話で選択した方針は、Data API OFF、新規テーブルの自動公開OFF、automatic RLS ON。

直接Postgres接続だけを使うアプリではData APIを無効化できる。[T9] Supabase Authは認証用途として別に利用する。Data APIを使うDB操作コードを、公式サンプルから無自覚にコピーしない。

### 11.2 接続先

Vercel等の短命な接続には接続プールを検討する。SupabaseのTransaction poolerではprepared statementsの制約があり、ドライバーに合った設定が必要である。migration用接続は、アプリの実行時接続と区別する。[T10]

具体的なDBドライバーは初期化時に決める。`postgres`を使う場合等、採用したドライバーで接続・切断・TLS・prepared statementsを検証する。

### 11.3 権限

| 実行主体 | 必要な範囲 |
|---|---|
| Publicサーバ | 公開イベント・検索索引・承認済み一般知識の読取 |
| Adminサーバ | 管理用読取、override、設定、公開状態の変更 |
| Updater | 公式値・生成物・索引・更新履歴の更新 |
| migration | スキーマ変更。通常実行時と分離する |

RLSをONにしただけでAdminの認可が完成するとは考えない。DB所有者やBYPASSRLS等の権限はRLSを迂回できる。[T11] また、直接DB接続にはSupabase Authの利用者文脈が自動で伝わるとは限らない。

最小権限の接続ロールを公開前に整える。通常のPublicリクエストへmigration用の強い権限を渡さない。

## 12. 環境変数と設定

以下は変数名の初期案。実値は本書・Git・チャット・LLM出力へ記載しない。

| 設定 | Updater | Admin | Public | 備考 |
|---|---|---|---|---|
| DATABASE_URL | 書込用 | 管理用 | 読取用 | 同名でも配備先ごとに権限を分ける |
| DATABASE_MIGRATION_URL | 開発・migration時のみ | 通常不要 | 不要 | 通常実行へ配布しない |
| LLM_PROVIDER / LLM_MODEL | 必要 | 再生成は原則Updaterへ委譲 | 必要 | 対応モデルを明示 |
| OPENAI_API_KEY / ANTHROPIC_API_KEY等 | 必要な提供元のみ | 原則不要 | 必要な提供元のみ | サーバ専用 |
| EMBEDDING_PROVIDER / EMBEDDING_MODEL / EMBEDDING_DIMENSIONS | 必要 | 通常不要 | 必要 | 空間ID一致を確認 |
| NEXT_PUBLIC_SUPABASE_URL | 通常不要 | 必要 | 通常不要 | Admin認証用 |
| NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | 通常不要 | 必要 | 通常不要 | 公開可否はキー種別と用途で判断 |
| TRIGGER_SECRET_KEY | CLI・管理等必要時 | ジョブ起動・設定同期 | 不要 | 環境と必要権限を限定 |
| 管理者許可設定 | 不要 | 必要 | 不要 | 個人情報の実値をdocsへ書かない |
| 非秘密の制限値・機能フラグ | 必要 | 必要 | 必要 | キーそのものを管理画面で編集しない |

`NEXT_PUBLIC_`に秘密を入れない。LLMのモデル名・提供元変更とAPIキーの発行・ローテーションを区別する。自動的に別の高額モデルへフォールバックしない。

## 13. 配備

同じGitHubリポジトリに対して、Vercelでは以下の2プロジェクトを設定する。[T12]

| Vercelプロジェクト | Root Directory |
|---|---|
| nomaps-finder | apps/web |
| nomaps-finder-admin | apps/admin |

UpdaterはTrigger.devへ別に配備する。GitHub連携による自動deployは任意で、最初からVercel連携等を重ねない。

Previewに本番書込資格情報を渡さない。初回デプロイだけで自動クロールやDB migrationが無条件に走らないようにする。スケジュール有効化と本番DB変更は運用者の明示操作とする。

Supabaseのリージョンとサーバ実行場所は近づけるが、環境構築中の画面だけで実設定が検証済みとはしない。

## 14. 障害時の縮退

| 障害 | 動作 |
|---|---|
| NoMaps取得失敗 | 最後の有効データで継続。最終成功時刻と要確認状態を残す |
| LLM要約失敗 | 新規生成物を捏造しない。原文と失敗状態を保持して再試行 |
| 推薦理由失敗 | 事実カードを返し、理由の省略／失敗を示す |
| 質問解釈失敗 | 条件を勝手に無視せず、聞き直し／再試行 |
| Embedding生成失敗 | 最新のキーワード検索等で縮退できる。劣化を隠して同じ精度を保証しない |
| DB障害 | 空検索結果と混同せず利用不可を表示 |
| Trigger設定同期失敗 | DB希望設定と実反映の不一致を管理画面へ表示 |
| 利用量上限 | 新たな有料呼出を停止し、再試行可能時刻等を提示 |

## 15. 検証と実装順序

### 15.1 開発順序

1. 文書を読み、矛盾・未確定事項を短く確認する。
2. workspace、各package、Next.jsの骨格、環境変数検証を初期化する。
3. 共通データ契約と、提供HTML2件のoffline parser testを実装する。
4. 実一覧と別形式ページを少数検証する。ここで確認範囲を更新する。
5. DB/migration、公式値・生成値・override・公開用投影を実装する。
6. Updaterを手動実行し、差分・再実行・失敗時保持を確認する。
7. ダミーのPublished Eventで共有カードとチャットの仮UIを作る。
8. Admin認証・編集・プレビュー・即時更新を接続する。
9. 条件解釈、検索、理由、一般質問、カレンダーリンクを接続する。
10. 本番権限・費用制限・実データ・デプロイ・定期更新を検証する。

これは初期計画であり、UIの完成を全工程の前提にしない。

### 15.2 自動テスト

parser、時刻条件、料金のフォールバック、override、変化時の生成・索引無効化、カレンダー変換、LLM出力検証を優先する。通常テストはネットワークと有料APIなしで動かし、AIはmockにする。

本番DBをテストで消さない。DB統合テスト用の環境が未用意なら未実施と記録する。Dockerを必須にせず、隔離した開発DB等を選ぶ。

Playwrightはクロールの必須技術ではない。将来ブラウザUIテストに使う場合は、それとは別用途として判断する。

## 16. 従来説明から仕様へ持ち込まない前提

- 「300件だから全てのデータ形式を確認済み」ではない。
- 「同じ次元のEmbeddingなら比較可能」ではない。
- 「Supabase Authにログインできれば全員管理者」ではない。
- 「Data APIをOFFにすれば、直接DB接続の認可は不要」ではない。
- 「pnpm/nodeを許可してGitコマンドを禁止すれば破壊操作を完全に防げる」ではない。
- 「OpenAIのProject予算を設定すれば必ず即時停止する」ではない。公式ヘルプはProject budgetを通知用のsoft thresholdとして説明している。[T13]
- 「APIキーでモデル一覧を取得できれば課金を含め推論動作確認済み」ではない。推論／Embeddingの実呼出は別に確認する。
- 「コードだけ渡せばDB・Auth・外部サービスまで自動で移管される」ではない。

## 17. 公式技術参照

以下は2026-09-09に確認した公式資料。プロダクトの目的・対象範囲を変更する根拠ではなく、選択技術の接続方法の確認用である。

[T1]: https://pnpm.io/ "pnpm: workspaceとlockfile"
[T2]: https://orm.drizzle.team/docs/extensions "Drizzle: PostgreSQL extensions"
[T3]: https://trigger.dev/docs/tasks/scheduled "Trigger.dev: Scheduled tasks"
[T4]: https://trigger.dev/docs/management/schedules/update "Trigger.dev: Update Schedule"
[T5]: https://supabase.com/docs/guides/auth/server-side/nextjs "Supabase: Next.js / SSR認証"
[T6]: https://github.com/pgvector/pgvector "pgvector公式リポジトリ"
[T7]: https://ai-sdk.dev/docs/foundations/providers-and-models "AI SDK: Providers and Models"
[T8]: https://ai-sdk.dev/docs/ai-sdk-core/provider-management "AI SDK: Provider & Model Management"
[T9]: https://supabase.com/docs/guides/database/secure-data "Supabase: Securing your data"
[T10]: https://supabase.com/docs/guides/database/connecting-to-postgres "Supabase: Connect to your database"
[T11]: https://supabase.com/docs/guides/database/postgres/row-level-security "Supabase: Row Level Security"
[T12]: https://vercel.com/docs/monorepos "Vercel: Using Monorepos"
[T13]: https://help.openai.com/en/articles/9186755-managing-your-work-in-the-api-platform-with-projects "OpenAI: Project budgets"
