# NoMaps Finder — データモデルと更新契約

文書版：0.1  
基準日：2026-09-09  
関連：[requirements.md](requirements.md) / [architecture.md](architecture.md) / [scraping-spec.md](scraping-spec.md)

## 0. 位置付け

本書はデータの意味、関係、不変条件を定義する。Drizzleの実装コードではない。以下のフィールド名・状態名は、会話で決めた責務を実装するための**設計補足・初期案**である。物理カラムの細分化は変更可能だが、情報源の分離と更新契約は維持する。

表示用の短文しか残さず公式説明を破棄する方式は採用しない。公式情報を正本として残し、検索用情報は再構築可能な派生データとする。

## 1. データ全体の分類

| 分類 | 役割 | 作成・更新する主体 |
|---|---|---|
| Event Source | 公式から取得した事実・原文 | Updater |
| Event Generated | 要約・キーワード・独自イベント形式 | Updaterの事前生成 |
| Event Override | 人が修正した項目 | Admin |
| Published Event | 上記を合成した公開用の値 | 共通投影処理 |
| Event Search Document / Embedding | 意味検索用の派生情報 | Updater |
| General Knowledge | 人が精査したNoMaps全般の知識 | 文書作成者、承認後Updater取込 |
| Participation Rule | 確認済みの参加条件・料金パターン | 運用者 |
| Settings / Runs / Changes | 更新設定・処理状況・監査 | Admin、Updater |

「イベントDB」と「RAG用DB」を物理的に分離しない。Supabase上の1つのPostgreSQL内で管理する。

## 2. 識別子と共通ルール

### 2.1 イベントID

アプリ内で安定したIDを発行する。タイトル変更、取得順の変更、一覧の並び替えで変化させない。

同一イベント判定の基本は、対象ソースと正規化済み詳細URL。URLが変わった場合の自動同一視はしない。明示的なリダイレクトや運用者判断がない限り、タイトルが似ているだけで統合しない。

URLのslug、画像名、JavaScriptのターゲット番号からイベントID・日付・時刻を推定しない。

### 2.2 URL

`official_url` は実際の取得元、canonical等を検証して保存する。canonicalが外部サイトへ向く場合は無条件に信頼しない。

一覧と詳細の突合せでは、相対URLの解決、フラグメントの除去、確認済みの末尾スラッシュ等の扱いを共通化する。意味のあるqueryを無条件に削除しない。

### 2.3 時刻

NoMaps 2026の日時解釈は `Asia/Tokyo` を使用する。API境界はタイムゾーンを含むISO 8601、確定した時点のDB保存は `timestamptz` 等で扱う。

タイムゾーン名は別途保持する。DBがUTCで返すことと、日本時間で表示することを分ける。

### 2.4 null・未掲載・解析失敗

次を同一視しない。

| 状態 | 意味 |
|---|---|
| 値あり | 構造に従って取得・検証できた |
| 明示未定 | 原文が明示的に未定としている |
| 原文に未掲載 | 対象項目が存在するが空、又は掲載が確認できない |
| 解析失敗 | 想定構造と異なり値を正しく取り出せなかった |
| 対象外／該当なし | その項目が当該イベントに適用されない |
| 要確認 | 解釈や対応付けが未確定 |

nullだけで全状態を表さず、フィールド別の品質情報を持つ。解析失敗を「終了時刻未定」と言い換えない。

## 3. Event Source

以下は論理フィールドである。

| フィールド | 内容 |
|---|---|
| id | 安定したアプリ内イベントID |
| source_kind | v1はNoMaps公式一覧由来を表す種別 |
| edition_year | 対象年。v1は2026 |
| official_url | Fetcher検証後に採用されたfinal_url |
| discovered_from_url | 発見元公式一覧のURL（例: https://no-maps.jp/2026/program） |
| discovered_detail_url | 一覧カード上に実際に記載されていた詳細ページhref |
| canonical_url_raw | ページ上のcanonical原値。検証前の値を追跡できる |
| title | `h2.pg_ttl`由来の正式タイトル |
| official_tags_raw | 一覧カード上に存在したタグ原値配列 |
| official_categories | 一覧で対応付けた公式カテゴリ配列（公式filter定義と一致） |
| official_format_tags | 公式側にある副分類が取れた場合の配列（確認済み形式タグと一致） |
| schedule | 後述の公式スケジュール |
| venue_name | 会場名 |
| venue_address | 住所。ない場合はnull |
| venue_url | 会場の案内リンク。公式詳細URLとは別 |
| participation_raw | `.ticket`から得た原文 |
| official_description | `.pg_desc`以下から取得した原文テキスト |
| description_blocks | 段落・見出し等を保持した解析結果。必要に応じて使用 |
| speakers | 取得できた登壇者の名前・所属等。任意の補助項目 |
| first_seen_at | 初めて発見した日時 |
| last_seen_at | 完全取得に成功した一覧で最後に確認した日時 |
| last_fetch_attempt_at | 最後に取得を試みた日時 |
| last_fetched_at | HTML取得が成功した日時 |
| last_parsed_at | 解析に成功した日時 |
| source_reported_updated_at | 公式が明示する更新日時。存在しないならnull |
| source_revision | 意味のあるソース変更時に増える版 |
| source_hashes | 重要フィールド別のハッシュ |
| validation_issues | 欠損・解析失敗・要確認の内容 |
| visibility | 公開、保留、非表示等の運用上の状態 |
| disappearance_state | 正常、一覧消失候補、確認済み取り下げ等 |

### 3.1 タグ原値と構造化分類の関係

公式一覧カード上のタグは、分類不能な値を推測で加工したり破棄したりせず、以下の関係で保持・分類する。

- **`official_tags_raw`**: 一覧カード（`.tag_category_list` や `.pg_tag`）に存在したタグ原値の完全な配列。タグの消失を防ぐ。
- **`official_categories`**: 公式一覧HTMLの詳細検索モーダル（`#category-filter`）で「カテゴリ」として明示定義されている集合（2026年一覧fixture時点では16種）に一致したタグ。
- **`official_format_tags`**: 公式カテゴリ定義には含まれないが、開催形式・セッション形態を表すものとして確認済みの副分類タグ（`カンファレンス`, `展示`, `実験`, `イベント`, `交流`）。
- **その他のタグ（未分類タグ）**: `HOKKAIDO UNIV.` 等、公式カテゴリ定義にも形式タグにも該当しないタグ。これらは意味を推測して形式タグ等へ混入させず、また破棄もせず、`official_tags_raw` にそのまま保持する。診断・解析時は `official_tags_raw - official_categories - official_format_tags` から導出する。

`source_reported_updated_at`に取得日時やWordPressキャッシュ生成時刻を代入しない。キャッシュ生成時刻は記事本文の更新日時ではない。

原文HTMLの最新有効版または必要な取得スナップショットを、管理者だけが参照できる場所へ保存する。DBか保護された保存領域かは実装時に決める。公開Webの静的ファイルとして配布しない。

原文HTMLの保管は任意実行を意味しない。解析・差分用のテキストとして扱う。

## 4. Schedule

### 4.1 原値を失わない

| フィールド | 内容 |
|---|---|
| start_date_raw / end_date_raw | `generateProgramDay`から得た文字列 |
| start_time_raw / end_time_raw | `generateProgramTime`から得た文字列 |
| start_date / end_date | 検証済みのローカル日付 |
| start_time / end_time | 検証済みのローカル時刻 |
| timezone | Asia/Tokyo |
| kind | SINGLE_DAY_TIMED / MULTI_DAY_UNVERIFIED / UNSPECIFIED等 |
| start_at / end_at | 正確な一つの時間区間として確定できる場合だけ設定 |
| evidence | 元の要素・関数名・取得revision |
| quality | 値の品質情報 |

### 4.2 v1で確定している扱い

提供された2ページは開始日と終了日が同じ単日イベントである。

| fixture | start_at | end_at |
|---|---|---|
| Conference | 2026-09-24T15:00:00+09:00 | 2026-09-24T15:50:00+09:00 |
| Meet Up | 2026-09-25T18:00:00+09:00 | 2026-09-25T20:00:00+09:00 |

出所は [scraping-spec.md](scraping-spec.md) のfixture。Meet Upの本文にある18:30を `start_at` に使わない。v1で `doors_open_at`、`main_event_start_at` 等の個別補正フィールドを必須にしない。

### 4.3 複数日・不規則な時刻

開始日と終了日が異なるだけでは、以下のどれか決められない。

- 期間中ずっと連続開催する。
- 各日同じ時間に開催する。
- 一部の日だけ開催する。
- 日によって時間が異なる。

したがって、未検証の範囲から複数の `occurrences` を自動生成しない。原値を保持して期間表示は可能にするが、厳密な時刻検索やカレンダー登録では確定した単一区間と区別する。

複数日を確認できる実データが得られた段階で、`schedule.kind`の追加や開催回配列を検討する。現段階で別の開催回管理サービスを作らない。

時刻欠損を終日扱いにしない。終了が開始以下の場合も、本文の根拠なく翌日終了と補正しない。

## 5. Event Generated

| フィールド | 内容 |
|---|---|
| generated_summary | 客観的な2〜3文。運用情報・推薦表現を混ぜない |
| generated_keywords | 内容に基づく3〜5語程度 |
| generated_event_types | 独自分類。公式から確定できない場合の補助 |
| generation_input_hash | 実際に生成に使った入力のハッシュ |
| prompt_version | 使用したプロンプトの版 |
| provider / model | 生成した提供元と実モデル |
| generated_at | 生成日時 |
| generation_state | 未生成、生成済み、失敗、再確認が必要等 |
| validation_result | 生成後の検証・運用者確認の状態 |

要約、キーワード、形式を1回の呼出で生成してよい。要約だけが変わる場合も、他の生成物の有効性を個別に判断できるようにする。

イベント形式の初期語彙は `SESSION`（セッション）、`EXHIBITION`（展示）、`PARTICIPATORY`（参加型）、`NETWORKING`（交流）、`OTHER`（その他）を**設計補足**とする。必要なら複数値を許す。公式カテゴリの保存先はこの配列ではない。

時刻・料金・会場・公式カテゴリを生成結果のキーとして受け付けない。生成モデル変更だけを理由に全イベントを自動再生成しない。

## 6. Participation

### 6.1 独立した観点

参加条件を一つの「有料／無料」enumだけに押し込まない。

| 観点 | 値・意味 |
|---|---|
| raw_label | 公式の「要チケット・パスポート」「無料」「その他」等 |
| registration_status | REQUIRED / NOT_REQUIRED / PARTIAL / UNKNOWN |
| display_pattern | PASSPORT_ONLY / PASS_OR_TICKET / OFFICIAL_MEETUP / FREE / FREE_REGISTRATION / PARTIAL_REGISTRATION / SPECIAL / UNKNOWN |
| rule_id / rule_version | 適用した確認済みテンプレート |
| price_rows | 表示ラベルと値。必要なら金額・通貨・単位を別にも持つ |
| note | 確認済みの短い注意書き |
| evidence_urls | 根拠ページ |
| reviewed_at | 人が確認した日時 |
| assignment_evidence_hash | ルールを適用した際の元情報ハッシュ |
| needs_review | 元情報・ルールの変更により再確認が必要か |

`FREE` は申込不要を意味しない。`PASSPORT_ONLY` はその場で誰でも入場できる保証ではない。

### 6.2 ルールの意味

`display_pattern`は表示方法を選ぶためのもの。料金そのものをenumに直書きしない。

確認済みルールは、適用対象、必要な原文条件、表示行、出典、確認日を持つ。適用対象は確認済みのイベントID集合、正確なプログラム群等とし、**公式カテゴリMEET UPだけで公式Meeeeeeeet!!の価格を適用しない**。

パス価格・特典はこの文書のサンプルに固定しない。提供Meet Up fixtureで確認できるのは、その保存時点の個別料金とチケットページへの案内であり、全パスポート特典ではない。

### 6.3 未知の値

既知規則に一致しなければ、raw_labelを残した上で `UNKNOWN` とし、「参加条件は詳細をご確認ください」を表示する。

複雑な本文から参加条件を安全に取り出せない場合に、LLMへ意味抽出を代行させて確定事実にしない。必要なら運用者が `SPECIAL` または適切な既知パターンとして確認・編集する。

### 6.4 変更時

参加費「未定→1,000円」が独立した取得値として得られるなら、その値だけ更新できる。

しかし、本文の中にだけ書かれた変更なら、構造化フィールドの変更とは限らない。認識済み規則で解釈できなければ、要確認にして旧自動料金表示を無効化する。要約をKEEPにしたことを料金確認完了の代わりにしない。

## 7. Event Override

### 7.1 必要な情報

| フィールド | 内容 |
|---|---|
| event_id | 対象イベント |
| patch | 手動で指定したフィールドだけの値 |
| base_source_hashes | 修正時の対象公式フィールドのハッシュ |
| base_generated_revision | 修正元に生成物があればその版 |
| override_revision | 同時編集の競合検出用 |
| edited_by | 許可された管理者の識別子 |
| edited_at | 変更日時 |
| reason | 変更理由。事実修正は必須 |
| evidence_url / evidence_note | 必要に応じた確認根拠 |
| review_flags | 公式変更との不一致等 |

### 7.2 未指定・空・解除

`patch` にキーがない場合は手動修正なし。キーが存在し空配列であれば、例えば「キーワードを意図的に空にした」と扱える。

修正解除はキーの削除等の明示操作とする。nullが解除なのか明示的な空値なのかを曖昧にしない。必須の事実値を空にする場合は、公開・日時検索・カレンダー可否も再検証する。

### 7.3 フィールドごとの優先順位

| フィールド | 公開値 |
|---|---|
| タイトル、日時、会場等の事実 | 有効な手動修正があればそれ、なければ公式値 |
| 要約 | 有効な手動修正があればそれ、なければ有効な生成要約 |
| キーワード | 有効な手動修正があればそれ、なければ生成値等の確定した候補 |
| イベント形式 | 手動修正 → 確認済みの公式分類の対応 → 決定論的Source Rule → 生成分類（Evidence Gate付きFallback） → その他 |
| 参加条件 | 確認済み手動修正 → 有効な規則の結果 → raw_labelと詳細確認案内 |

「Manual > Generated > Official」という単純な全フィールド共通の合成にはしない。事実にLLM生成値を挟む余地を作らない。

#### 7.3.1 イベント形式の決定論的解決（Event Type Resolution）

公開用イベント形式（`PublishedEvent.event_types`）は、LLM出力を直接信頼するのではなく、決定論的な `resolvePublishedEventTypes(...)` パイプラインによって解決する。

1. **手動修正（Manual Override）**：
   運用者が明示指定した形式配列を最優先かつ絶対値として採用する。
2. **確認済みの公式分類の対応（Confirmed Official Mapping）**：
   NoMaps 2026実データ全件の監査に基づき、形式が一意に特定できたもののみを機械対応（`official_format_tags`: 「カンファレンス」→`SESSION`、「展示」→`EXHIBITION` / `official_categories`: 「CONFERENCE」→`SESSION`、「MEET UP」→`NETWORKING`）。
   ※「交流」タグはZUMBA（屋外フィットネス）や親子ライブ（エンタメ鑑賞）など多岐にわたりNETWORKINGとは限らないため、Hard Mappingからは明示的に除外。
   ※これらの公式マッピングは「2026年実データの全件確認に基づく現在の整合」であり、将来年度やtaxonomy改定でも永久に保証されるものではないため、年度ごとに見直し可能な設計とする。意味が広範な「イベント」「実験」や分野カテゴリ（「SPORTS」「FOOD」「連携事業」等）も機械対応しない。
3. **決定論的Source Rule**：
   タイトルおよび公式説明原文（`title` + `official_description`）中の明示的表現（強い形式表現: 「トークセッション」「パネルディスカッション」「ワークショップ」「体験ブース」等）から判定。文脈上の偽陽性（「実体験を語る」「体験談」「交流について議論」「展示の未来を語る」「本音トーク」等）を否定パターン（Negative Exclusion）で決定論的に除外。
4. **生成分類（Evidence Gate付きFallback）**：
   上記で形式が確定しない、または追加形式候補がある場合、LLM生成分類（`generated_event_types`）を候補として評価。ただし、原文中に該当形式を支持する客観的根拠（Evidence）が存在しない場合は Evidence Gate により reject し採用しない（例：和太鼓演奏等のステージ演奏が誤って `PARTICIPATORY` と推定されても、原文に体験・参加の根拠がなければ reject）。
5. **その他（Fallback OTHER）**：
   いずれの具象形式も成立しない場合は `OTHER` を付与。分類不能な場合や根拠が曖昧な場合は、無理に具象形式を付与せず中立的な `OTHER` を許容する。
6. **複数形式と排他規則**：
   「展示 + 体験（EXHIBITION + PARTICIPATORY）」や「セッション + 交流（SESSION + NETWORKING）」などの複合形式は保持する。ただし、具象形式が1つ以上成立した場合は `OTHER` と共存させず、`OTHER` を自動除外する。

**Resolverの基本姿勢：**
Resolverは「絶対に正しい形式を生成する万能の仕組み」ではなく、「公式根拠と明確なSource evidenceを優先し、LLM推定の明らかな誤りを減らし、判定理由（Provenance）を監査可能にするもの」である。


### 7.4 公式更新との関係

自動取得は手動修正を削除・上書きしない。公式の対象フィールドが変わったら、基準ハッシュとの差分を検出しAdminで目立たせる。

**設計補足：** 構造上有効な手修正は原則維持し、運用者が解除・修正する。原文変更を理由に手修正を自動破棄しない。一方、形式不正・存在しないURL・不可能な時刻等の検証失敗値は、手修正でも公開しない。

事実修正の期限切れによる自動失効等はv1必須にせず、必要なら別途決める。

## 8. Published Eventと表示用データ

### 8.1 公開用投影

Published EventはSource・Generated・Overrideから導出する。物理テーブル数を増やすこと自体が目的ではない。

公開検索で必要なフィールド：

- event_id、公開状態、公開revision。
- タイトル、公式カテゴリ、イベント形式。
- スケジュール、会場、住所。
- 要約、キーワード、参加条件の表示モデル。
- 公式詳細URL。
- 最後の取得成功日時、品質警告。
- 現行の検索文章ハッシュ。

UIには原則これを渡す。内部の接続情報、raw HTML、生成プロンプト、管理者ID、監査履歴、Embeddingは渡さない。

**検索・Embeddingでの制約と取り扱い方針（Hard Truthにしない）：**
- 今後の検索機能（Facet、Filter、Ranking、検索インデックス文章、Embeddingメタデータ等）では、DB rawの `events.generated_event_types` を直接使用せず、必ず `PublishedEvent.event_types`（または共通の `resolvePublishedEventTypes` で決定論的に解決された形式）を使用する。`generated_event_types` はあくまでAIが推定した候補であり、単独で公開検索の判定基準にしてはならない。
- **検索のフォールバック性:** 検索機能において、Resolved Event Type は通常、ランキングシグナル（スコア加点）、ファセット集計、クエリ意図解釈の補助として柔軟に利用する。例えば利用者が「体験できるイベント」と検索した場合、`event_types = ['PARTICIPATORY']` だけで検索対象を排他的にハードフィルターしてはならない。Semantic Search（Embedding類似度）、タイトル、キーワード、要約、本文全体から体験系イベントを幅広く拾える余地を確保する。
- **強い制約の適用:** 一方で、利用者が「展示のみ」「ミートアップのみ」と明示的な形式絞り込み（ファセット選択等）を行った場合に限り、Resolved Event Type を厳格なフィルター条件として適用する。これにより、万一イベント形式の分類に軽微な誤差があった場合でも、検索結果からイベントが完全消失する事態を防止する。

### 8.2 CardViewModel

Published Eventに、当該応答の推薦理由と参照番号を合成した表示用オブジェクト。推薦理由はイベントDBの固定属性として保存しない。

| フィールド | 出所 |
|---|---|
| event_id / event_revision | Published Event |
| ordinal / response_id | 今回の検索応答 |
| title / labels / schedule / venue | Published Event |
| summary / keywords / participation_display | Published Event |
| recommendation_reason | 今回の理由生成結果。失敗時はnull可 |
| detail_url | Published Eventの公式URL |
| calendar_url / calendar_available | 確定日時等から機械的に導出 |
| warnings / last_fetched_at | Published Event |

GoogleカレンダーURLは導出データなので、永続保存必須ではない。URLのパラメーターへ推薦理由や利用者の関心を入れない。

## 9. Event Search DocumentとEmbedding

### 9.1 検索用文章

タイトル、分類、キーワード、要約、公式説明を安定した規則で結合する。任意で登壇者名・所属を補助に加える。フォーマットを版管理する。

元の公式説明はEvent Sourceに残す。検索用文章は削除・再作成できる派生物。

料金や共通注意書きは意味検索の主題と混同しやすいため、確認済みの方法で分離できる部分は検索用入力から除外できる。原文保存自体から削除しない。

### 9.2 索引のフィールド

| フィールド | 内容 |
|---|---|
| event_id | Eventへの参照 |
| chunk_index | 初版は原則0。必要になった場合の拡張余地 |
| search_text | 実際にEmbeddingした文章 |
| search_text_hash | その文章のハッシュ |
| search_text_version | 組立方法の版 |
| embedding_space_id | 提供元・モデル・次元・前処理等を識別するID |
| provider / model / dimensions | 実際に使用したEmbedding設定 |
| embedding | 数値ベクトル |
| indexed_at | 作成日時 |
| status / error_code | 作成状態 |

v1は原則1イベント1文章から始める。提供元の入力上限を超えた場合、全文を使ったように見せて黙って後半を切らない。失敗・要確認として扱い、分割の導入が必要なら小さく追加する。分割してもEvent自体を複製しない。

### 9.3 不変条件

- 検索文とイベントを同じEmbedding空間で処理する。
- 次元が同じだけでは互換とみなさない。
- NaN、無限大、不正な次元、距離計算不能なベクトルを保存しない。
- 現行 `search_text_hash` と一致しない索引を最新として使わない。
- 表示や時刻filterはEmbeddingに埋め込まれた古い文章ではなくPublished Eventを使う。
- モデル変更時は既存のEvent・overrideを壊さず索引を作り直す。
- 切替途中に旧モデルと新モデルの距離を同じ順位表へ混ぜない。

### 9.4 日時だけ変わった場合

検索用文章が日時を含まない設計なら、日時更新だけでEmbeddingを再生成する必要はない。更新対象は公開事実とその日時filter。

一方、タイトル、内容、キーワード、形式、手動要約が変わり検索入力が変化したら索引更新が必要である。

## 10. General Knowledge

### 10.1 編集の正本

`general/` に人が編集・確認するMarkdownを置く。DBは検索・回答のための配布先とする。編集の正本がファイルとDBに分裂しないようにする。

現在想定する分類はabout、ticket、participation、side-events等。文書自体はこの仕様書セットには含めない。公式情報の照合後に別途作る。

### 10.2 文書のメタデータ

| フィールド | 内容 |
|---|---|
| id | 安定した文書ID |
| category | about / ticket等 |
| edition_year | 対象年 |
| title | 文書名 |
| content | 人が確認した本文 |
| sources | 根拠URLの配列 |
| checked_at | 根拠を確認した日時 |
| status | DRAFT / APPROVED / RETIRED |
| content_hash / version | 配布・更新の追跡 |
| dependent_rule_ids | 料金等の共通ルール参照。必要時 |

承認済みのみ回答対象。資料にない条件をLLMに補完させない。文書が少なければカテゴリ・語句で選ぶ方式でもよく、General Knowledge用のVector DBを別契約しない。Embeddingが必要になった場合は同じDBの派生索引とする。

## 11. Queryと会話状態

### 11.1 SearchQuery

| フィールド群 | 内容 |
|---|---|
| reference_datetime / timezone | 「今日」「明日」等の基準 |
| dates / time_window / time_mode | 指定日、開始以降、終了以前、区間内、開催中等 |
| interests | 自由文の興味 |
| required_categories / excluded_categories | 公式カテゴリ条件 |
| required_event_types / excluded_event_types | 独自形式条件 |
| venue_query | 会場名等の文字列条件。経路検索ではない |
| participation_constraints | 明示的に指定された条件。不明値は適合とみなさない |
| excluded_event_ids | 既出・明示除外されたイベント |
| requested_count | 希望件数 |
| interpretation_notes | 暫定解釈、確認が必要な点 |

任意SQLや任意ツール名を入力できる形式にしない。LLMが返した文字列・配列・範囲をZod等で検証する。

### 11.2 ConversationState

ブラウザ内で表示履歴、直近の確定条件、回答ごとのevent_id配列を保持する。サーバに一般利用者の会話テーブルを作らない。

「2番」は、どの回答の2番かを紐付ける。識別が曖昧な場合は聞き返す。カード本文を利用者が書き換えて送信しても、DB事実として採用しない。

## 12. Updater Settings

| フィールド | 内容 |
|---|---|
| target_year / source_allowlist | 対象年と許可するソース |
| auto_update_enabled | 自動実行の有効状態 |
| schedule / timezone | 希望周期とAsia/Tokyo等 |
| settings_revision | 設定の版 |
| trigger_schedule_id | 実スケジュールへの参照 |
| schedule_sync_state | 未反映／反映済み／失敗 |
| crawl_interval / concurrency / timeout / retry_limit | 負荷と処理制限 |
| generation_policy | 原文変更時のみ等の処理方針 |
| participation_rule_set | レビュー済みのルール集合 |
| updated_by / updated_at | 変更者と日時 |

APIキー・DBパスワードはこの設定に保存しない。モデル名等の非秘密設定の置き場所は環境変数と二重管理せず統一する。

設定の変更時点と実行ジョブが使用した設定revisionを記録する。

## 13. Update Run

| フィールド | 内容 |
|---|---|
| id / external_run_id | アプリ内IDとTrigger.devのrun ID |
| environment | 開発／本番等 |
| job_type | 全件、個別、再生成、索引更新等 |
| requested_by / trigger_kind | 管理者要求／スケジュール等 |
| requested_at / started_at / finished_at | 状態の時刻 |
| status | QUEUED / RUNNING / SUCCEEDED / PARTIAL / FAILED / CANCELLED |
| settings_revision | 使用した設定版 |
| counts | 発見、新規、変更、無変更、失敗、要確認等 |
| warnings / error_summary | 秘密情報を含まない診断 |
| per_event_results | 必要な範囲のイベント別結果 |
| estimated_usage | 必要ならトークン・呼出数等の集計 |

本番と開発のジョブを取り違えない。ブラウザ接続が切れたことを、ジョブが停止したことと同一視しない。

## 14. Change / Audit

イベントと設定の変更を追跡する。初版では共通の変更ログを用いてよい。

| フィールド | 内容 |
|---|---|
| id | ログID |
| entity_type / entity_id | event / settings / general等 |
| event_id | イベントの場合 |
| operation | source_updated / generated_updated / override_set / override_cleared等 |
| field_paths | 変更項目 |
| old_values / new_values | 必要な範囲の変更前後 |
| actor_type / actor_id | Updater／管理者 |
| reason / source_url | 根拠 |
| occurred_at / run_id | 時刻と実行 |

秘密情報、一般利用者の会話全文、認証トークンをログへ保存しない。APIエラーを丸ごと保存してAuthorizationヘッダーを混入させない。

原文履歴・ログの無制限保管はしない。少なくとも最新の有効な原文、現在の生成物の根拠、復元・原因追跡に必要な変更履歴を残し、保存期間は運用設定で後から定める。

## 15. ハッシュの使い分け

| ハッシュ | 目的 |
|---|---|
| raw_html_hash | 取得ファイルの変化の参考。これだけで再生成しない |
| source_field_hashes | 日時、会場、原文、参加区分等の個別変更検知 |
| normalized_description_hash | 意味のある原文変更の検知 |
| generation_input_hash | 要約等に実際に渡した入力の一致確認 |
| search_text_hash | Embeddingに渡した文章の一致確認 |
| rule_evidence_hash | 料金ルール適用根拠の変更検知 |

HTMLのscriptには日時の実データがある。ページ全文からscriptを一律削除してから日付・時刻を探さない。

正規化は空白・改行等に限定し、金額、日時、否定語、限定条件を落とさない。過度なUnicode変換・記号削除で違う料金条件を同一視しない。

## 16. 物理テーブルの初期案

| テーブル | 主な内容 |
|---|---|
| events | 公式値、生成値、品質・公開状態、版・取得メタデータ |
| event_overrides | イベント単位の手動修正 |
| event_embeddings | 検索用文章とEmbedding |
| general_documents | 承認済み一般知識の配布データ |
| updater_settings | 設定とレビュー済み参加ルール |
| update_runs | ジョブ状態と結果 |
| event_changes | イベント・設定等の変更ログ |

必要になった場合に `general_embeddings`、個別実行結果テーブル、保存領域参照等を追加してよい。Published Eventはまずview／共通queryで表せる。最初からすべての論理概念を別テーブルにしなくてよい。

公開APIの利用回数を全インスタンスで制限する場合、匿名の集計カウンター等を同じDBに追加できる。これは利用者プロフィールではなく、保存情報と有効期間を限定した運用データとする。実装方式は公開前に決定する。

## 17. 制約・検証

- `(source_kind, official_url)`の一意性を確保する。
- 生成物・override・索引は実在するevent_idを参照する。
- 同一の原文・同一の生成条件で不要な二重生成をしない。
- 日付と時刻は文字列の形だけでなく、存在する日付・時間かを検証する。
- official_categoriesとevent_typesの配列を混同しない。
- 会場が欠けた場合にURL名や前のイベントの会場を補完しない。
- `.ticket`のラベルだけで金額・予約要否を埋めない。
- 手動修正は対象フィールドの許可リストで検証する。
- Publicは公開状態と有効な値を読む。原文・編集画面用の内部情報を全件返さない。
- 検索結果を返す前に、非表示、時刻条件、除外条件を現在の投影で確認する。
- 料金・日時等に矛盾する表示キャッシュを無期限に残さない。

## 18. 代表的な更新シナリオ

### S1：同じページを再取得

取得成功日時のみ更新。重要フィールドが同じなら生成物、手修正、Embeddingを維持する。

### S2：公式開催時刻だけ変更

Source Scheduleを更新し、Published Eventへ反映。本文の別時刻で補正しない。要約入力・検索文章が同じならAIを呼ばない。

### S3：本文の内容が変わったが要約は正しい

公式説明を更新。生成物への影響判定はKEEPでもよい。検索文章が変わるならEmbeddingは更新対象。

### S4：要約の一部が誤りになった

既存要約の必要部分だけ修正し、生成元とモデル等を記録。手動要約があるなら自動上書きせず要確認にする。

### S5：本文の参加費が変わった

独立フィールドで機械取得できる場合のみ値を自動更新。そうでなければ参加条件ルールの適用を再確認し、不明なまま旧金額を出し続けない。

### S6：管理者がキーワードを修正

Overrideを保存し、Published Eventを更新。検索入力が変わるため索引を更新。次回クロールで手修正を消さない。

### S7：一覧で見つからない

一覧の全範囲が取得できた場合だけ消失候補にする。1回で削除せず再確認／運用者確認へ。取得に失敗した一覧から消失を判断しない。

### S8：Embeddingモデル変更

EventとOverrideは維持。新しい空間の索引を構築・検証して切り替える。切替前後の検索文も同じ空間を使う。

## 19. 未確定として残す事項

複数日開催の完全な意味、全参加ルール、精密な保持期間、匿名API利用制限の集計単位、管理者ログイン方式、Embedding実モデル・次元、公開投影の物理実装は未確定である。

これらを埋めるために新サービスを自動追加しない。確認済みの単日イベント、UNKNOWN参加条件、mock AI、単純な検索から実装を進められる。
