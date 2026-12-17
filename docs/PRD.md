# Mina Tx Simulator — PRD ve Teknik Plan

> Çalışma adı. Kleene Labs, Aralık 2026.
> Bu doküman Claude Code'a devredilmek üzere yazıldı. En alttaki **"Claude Code için çalışma talimatları"** bölümünü önce oku.

---

# BÖLÜM 1 — PRD

## 1. Özet
Mina zkApp işlemlerini **ağa göndermeden önce** gerçek zincir durumuna karşı simüle eden ve başarısız olacaksa **nedenini insan diliyle açıklayan** bir geliştirici aracı. EVM dünyasında Tenderly'nin işlem simülatörü ve debugger'ının yaptığı işi Mina'ya getiriyoruz.

Konumlanma: "işlem görselleştirici" değil, **"göndermeden önce simüle et, hatayı açıkla"**.

## 2. Problem
- zkApp işlemi gönderildikten sonra başarısız olduğunda geliştirici `Account_app_state_precondition_unsatisfied` ya da `Update_not_permitted_app_state` gibi ham hata kodlarıyla baş başa kalıyor. Hangi alanın neden tutmadığı yazmıyor.
- Proof üretmek ve işlemi göndermek yavaş. Her deneme-yanılma döngüsü dakikalar alıyor.
- Local testler (LocalBlockchain) **gerçek zincir durumunu** bilmiyor. Testte geçen işlem mainnet'te başkası state'i değiştirdiği için düşebiliyor.
- Mesa upgrade'i ile işlem başına account update limiti arttı. İşlemler büyüyüp karmaşıklaştıkça hata ayıklama zorlaşıyor.

## 3. Hedef kullanıcılar
1. **zkApp geliştiricileri** (birincil): o1js ile kontrat yazan ve deploy eden ekipler.
2. **Audit / güvenlik ekipleri**: Bir işlemin ne yapacağını ve hangi koşullarda düşeceğini incelemek isteyenler.
3. **Mina ekosistem ekipleri / Foundation**: Geliştirici deneyimini iyileştiren bir public good.

## 4. Hedefler ve hedef olmayanlar

**Hedefler (MVP)**
- G1: `tx.toJSON()` çıktısını alıp gerçek mainnet veya devnet durumuna karşı simüle etmek.
- G2: Başarısızlıkta hangi account update'in, hangi alanın, beklenen ve gerçek değerle neden düştüğünü göstermek.
- G3: Account update ağacını web arayüzünde okunabilir göstermek.
- G4: Aynı motoru CLI ve TypeScript SDK olarak sunmak (CI'da kullanılabilsin).

**Hedef olmayanlar (MVP dışı)**
- Adım adım devre/bytecode debugger'ı (Faz 3+).
- Proof'un kriptografik doğrulaması (MVP'de proof'ların geçerli olduğu varsayılır, sadece mantıksal uygulama simüle edilir).
- Kendi indexer'ımızı veya archive node'umuzu çalıştırmak (node/altyapı işi kapsam dışı).
- Mina dışı ekosistemler (sonraki fazlarda kalıp taşınabilir).

## 5. Kullanıcı hikayeleri
- **US1:** Geliştirici olarak işlemimi göndermeden önce `simulate(tx)` çağırıp "bu işlem şu an mainnet'te geçer mi?" sorusunun cevabını görmek istiyorum.
- **US2:** İşlem düşecekse "AU #2, appState[3] için 5 bekliyordu, zincirde 7 var, son değiştiren işlem şu olabilir" gibi bir açıklama görmek istiyorum.
- **US3:** Web arayüzüne JSON'u yapıştırıp account update ağacını, bakiye değişimlerini, precondition'ları ve izinleri görmek istiyorum.
- **US4:** CI'da deploy öncesi `mina-sim check tx.json --network devnet` çalıştırıp başarısızlıkta pipeline'ı durdurmak istiyorum.
- **US5 (Faz 2):** AI asistanıma (MCP üzerinden) "işlemim neden düştü?" diye sorabilmek istiyorum.

## 6. Fonksiyonel gereksinimler (MVP)

| ID | Gereksinim | Kabul kriteri |
|---|---|---|
| F1 | İşlem girdisi | `tx.toJSON()` string'i veya dosyası kabul edilir, `Transaction.fromJSON` ile parse edilir. Geçersiz JSON'da anlaşılır hata verilir. |
| F2 | Durum çekme | İşlemdeki her (publicKey, tokenId) için hesap durumu seçilen ağdan çekilir. Ağ durumu (slot, blockchain length vb.) da çekilir. |
| F3 | Simülasyon | Çekilen durum yerel bir ledger'a aynalanır ve işlem uygulanır. Sonuç: `success` ya da `failed` + account update bazında hata listesi. |
| F4 | Pre-flight kontrolleri | Ledger'a aynalanamayan alanlar (bkz. Teknik Plan §4) JS tarafında ayrıca kontrol edilir. Sonuçlar ledger sonuçlarıyla birleştirilir. |
| F5 | Hata açıklama | Her hata kodu için şablon açıklama, beklenen/gerçek değer, olası sebep ve çözüm önerisi. Bilinen tüm kodlar kapsanır (bkz. §6 Teknik Plan). |
| F6 | Diff | Başarılı simülasyonda her hesap için önce/sonra farkı (bakiye, appState, nonce, permissions, VK hash). |
| F7 | CLI | `mina-sim check <file> --network <mainnet|devnet|url>`. Çıkış kodu: 0 başarılı, 1 başarısız, 2 araç hatası. `--json` ile makine okunur çıktı. |
| F8 | SDK | `simulate(tx, { network })` → tipli `SimulationResult` döndürür. |
| F9 | Web | JSON yapıştır → ağaç görünümü + simülasyon sonucu + açıklamalar + diff. Giriş gerektirmez. |

## 7. Fonksiyonel olmayan gereksinimler
- Tek bir işlem simülasyonu ağ çağrıları hariç < 5 saniye.
- Kullanıcı verisi saklanmaz (web'de işlem JSON'u sunucuda tutulmaz veya sadece istek süresince bellekte kalır).
- Açık kaynak (Apache-2.0 veya MIT). Grant başvuruları için gerekli.
- o1js sürümü sabitlenir. Mina upgrade'lerinde sürüm uyumu açıkça belgelenir.

## 8. Başarı metrikleri
- MVP sonrası 3 ay: en az 10 farklı ekibin/geliştiricinin kullanması (npm indirme + web kullanımı).
- Bilinen hata kodlarının %100'ü için açıklama şablonu.
- Gerçek mainnet işlemlerinden oluşan test setinde, zincirdeki gerçek sonuçla simülasyon sonucunun %95+ uyumu.
- Mina Builder Grant başvurusunun kabulü.

## 9. Mevcut araçlar ve farkımız
- **autrace** (npm): Account update'leri izleyip ASCII/PNG/SVG/Markdown olarak görselleştiriyor, zincirdeki işlemi gösterebiliyor. **Simülasyon ve hata açıklaması yok.** Ağaç görselleştirmesinde ilham/temel olarak değerlendirilebilir (lisansına bak).
- **mina-transaction-visualizer**: Mina dokümanlarındaki görselleri üreten eski kütüphane. Güncel değil.
- **Minascan**: Gönderilmiş işlemlerin detayı. Gönderim öncesi simülasyon yok.
- **o1js LocalBlockchain**: Simüle ediyor ama gerçek zincir durumunu bilmiyor ve dışarıdan tam hesap durumu yükleme API'si yok.
- **Fark:** Gerçek durumla, gönderim öncesi simülasyon + bağlamlı hata açıklaması + CLI/SDK/Web/MCP.

## 10. Grant bağlantısı
- Hedef: Mina Builder Grants (prototip ve tooling için, düşük bariyerli). Devamında Navigators.
- Grant milestone'ları Teknik Plan §9'daki fazlarla eşleştirilir.
- Kalıp ileride başka ekosistemlere taşınabilir (Stellar'da benzer bir visualizer/debugger SCF'den fonlanmış, bu kalıbın fonlanabilir olduğunu gösteriyor).

---

# BÖLÜM 2 — TEKNİK PLAN

## 1. Mimari

```
┌─────────────┐   ┌─────────────┐   ┌──────────────┐   ┌────────────┐
│  web (Next) │   │  cli        │   │  mcp (Faz 2) │   │  sdk users │
└──────┬──────┘   └──────┬──────┘   └──────┬───────┘   └─────┬──────┘
       └─────────────────┴────────┬────────┴─────────────────┘
                                  ▼
                     ┌─────────────────────────┐
                     │  @mina-sim/core          │
                     │  1. parse   (fromJSON)   │
                     │  2. fetch   (accounts,   │
                     │              network)    │
                     │  3. mirror  (ledger)     │
                     │  4. preflight (JS)       │
                     │  5. apply   (Ledger)     │
                     │  6. explain (templates)  │
                     │  7. diff                 │
                     └─────────────────────────┘
```

## 2. o1js 3.1.0 incelemesinden kritik bulgular
o1js 3.1.0 paketi (npm, Aralık 2026 itibarıyla güncel) incelendi:

1. **Node gereksinimi:** paketin `engines` alanı `node >=22.19.5` diyor. Proje bu sürüme sabitlenmeli.
2. **`LocalBlockchain` yetersiz:** Dışarıya sadece `addAccount(publicKey, balance)` açıyor. **appState, permissions, verification key, nonce, actionState gibi alanları dışarıdan yükleyen bir API yok.**
3. **Düşük seviye `Ledger` ana paketten export ediliyor:** `import { Ledger } from 'o1js'`. API'si:
   - `Ledger.create()`
   - `addAccount(publicKey, balance)`
   - `applyJsonTransaction(txJson, accountCreationFee, networkStateJson)`
   - `getAccount(publicKey, tokenId)`
4. **LocalBlockchain'in doğrulama akışı iki katmanlı:**
   - JS tarafı: `verifyAccountUpdate(...)` (`transaction-validation.js`) izinleri, imzaları ve `proofsEnabled` ise proof'ları kontrol ediyor. Eksik imzada hata atıyor.
   - OCaml/WASM tarafı: `ledger.applyJsonTransaction(...)` işlemi uyguluyor ve başarısızlıkta **account update bazında hata kodu listesi** içeren JSON fırlatıyor. o1js bunu `invalidTransactionError` ile biçimlendiriyor (`errors.js`).
   - Simülatör, doğrudan `Ledger` üzerinde çalışarak JS katmanındaki imza/proof kontrolünü atlayabilir. **OCaml katmanının imzaları doğrulayıp doğrulamadığı belirsiz, Spike S1'in ana sorusu bu.**
5. **Ağ durumu kontrol edilebilir:** `applyJsonTransaction` ağ durumunu JSON olarak alıyor. Şablon için `transaction-validation.js` içindeki `defaultNetworkState` kullanılabilir. Gerçek değerler `fetchLastBlock` ile çekilir.
6. **Hesap durumu çekme:** `fetchAccount({ publicKey, tokenId })` ve `setGraphqlEndpoint` / `setArchiveGraphqlEndpoint` (`fetch.js`).
7. **İşlem parse:** `Transaction.fromJSON(json)` mevcut.

## 3. Hata kodları (o1js 3.1.0 içinden çıkarıldı)
Açıklama katmanı en az bunları kapsamalı:

```
Account_action_state_precondition_unsatisfied
Account_app_state_precondition_unsatisfied
Account_balance_precondition_unsatisfied
Account_delegate_precondition_unsatisfied
Account_is_new_precondition_unsatisfied
Account_nonce_precondition_unsatisfied
Account_proved_state_precondition_unsatisfied
Account_receipt_chain_hash_precondition_unsatisfied
Amount_insufficient_to_create_account
Cancelled
Cannot_pay_creation_fee_in_token
Fee_payer_must_be_signed
Fee_payer_nonce_must_increase
Global_excess_overflow
Incorrect_nonce
Invalid_argument
Invalid_fee_excess
Local_excess_overflow
Overflow
Protocol_state_precondition_unsatisfied
Receiver_already_exists
Source_insufficient_balance
Source_minimum_balance_violation
Token_owner_not_caller
Unexpected_verification_key_hash
Update_not_permitted_access
Update_not_permitted_action_state
Update_not_permitted_app_state
Update_not_permitted_balance
Update_not_permitted_delegate
Update_not_permitted_nonce
Update_not_permitted_permissions
Update_not_permitted_timing
Update_not_permitted_token_symbol
Update_not_permitted_verification_key
Update_not_permitted_voting_for
Update_not_permitted_zkapp_uri
Valid_while_precondition_unsatisfied
Zkapp_command_replay_check_failed
```

Not: `Cancelled`, bir işlemdeki bir account update düştüğünde diğerlerinin aldığı koddur. Açıklama katmanı **asıl hatayı** öne çıkarmalı, `Cancelled`'ları gruplamalı.

## 4. Simülasyon yaklaşımı: durum aynalama
Ana zorluk, zincirdeki hesabın **tam** durumunu yerel ledger'a yüklemek.

### Yaklaşım A (tercih edilen): "seed" işlemi ile aynalama
1. `Ledger.create()` ile boş ledger aç.
2. Her hedef hesabı `addAccount(pk, balance)` ile oluştur. Bakiye zincirdeki bakiye olsun. Ayrıca bol bakiyeli bir "seeder" fee payer hesabı ekle.
3. Seeder fee payer'lı bir **seed zkappCommand** kur. Bu işlem her hedef hesap için şunları ayarlar: `appState`, `permissions`, `verificationKey`, `zkappUri`, `tokenSymbol`, `timing`, `delegate`, `votingFor`. Önce izinleri en gevşek hale getirip alanları yaz, en son gerçek izinleri yaz.
4. Seed işlemini `applyJsonTransaction` ile doğrudan uygula, JS `verifyAccountUpdate` katmanını atla. Eğer OCaml katmanı imza doğrulamıyorsa sahte imza ile çalışır (Foundry'deki "prank" mantığı).
5. Gerçek işlemi aynı ledger'a uygula ve sonucu oku.

**Aynalanması zor alanlar ve çözümler:**
- **nonce:** Sadece `incrementNonce` ile artar. Seçenek 1: N adet increment uygula (büyük nonce'larda pahalı). Seçenek 2 (önerilen): nonce kontrollerini **JS pre-flight** katmanında yap (işlemdeki nonce/precondition ile zincirdeki nonce'u karşılaştır), ledger'a uygulanan kopyada nonce'u normalize et.
- **actionState:** Sadece action dispatch ile değişir, doğrudan yazılamaz. `actionState` precondition'larını **JS pre-flight** katmanında zincirdeki değerle karşılaştır. Ledger kopyasında bu precondition'ı nötrle.
- **provedState, receiptChainHash:** Aynı şekilde JS pre-flight.
- **Proof'lar:** MVP'de doğrulanmaz, geçerli varsayılır. Arayüzde açıkça belirtilir ("proof doğruluğu simüle edilmedi"). İleride opsiyonel olarak o1js `verify` ile VK'ya karşı doğrulama eklenebilir.

**Önemli kural:** Ledger'a uygulanan kopyada yapılan her normalizasyon, sonuç raporunda **"pre-flight ile kontrol edildi"** diye işaretlenmeli. Kullanıcıdan hiçbir şey gizlenmemeli.

### Yaklaşım B (yedek): JS tabanlı uygulama
A çalışmazsa (OCaml katmanı imza doğruluyorsa ve atlanamıyorsa): o1js'teki `transaction-logic/apply.js` (`applyAccountUpdate`, kendi TODO'larına göre eksik) ve `SimpleLedger` temel alınarak precondition/permission/balance mantığını JS'te yeniden yazmak. Daha fazla iş ve Mina'nın gerçek mantığından sapma riski var. Golden testlerle doğrulanmalı.

### Yaklaşım C (son çare): Lightnet
o1js'in `Lightnet` desteğiyle yerel bir Mina ağı. Ağır ve yavaş, MVP için önerilmez.

## 5. Spike planı (Faz 0, 2-3 gün). Bunu geçmeden UI yazılmaz.

| Spike | Soru | Başarı kriteri |
|---|---|---|
| S1 | `Ledger.applyJsonTransaction` imza/proof doğruluyor mu? | Sahte imzalı bir seed işlemi bir hesabın appState'ini ve permissions'ını değiştirebiliyor. |
| S2 | Tam aynalama mümkün mü? | `fetchAccount` ile çekilen gerçek bir devnet zkApp hesabı (appState, permissions, VK) yerel ledger'a birebir aynalanıyor. `getAccount` sonucu, nonce/actionState hariç zincirdekiyle aynı. |
| S3 | Gerçek işlem simülasyonu | LocalBlockchain'de bilinçli olarak düşecek şekilde hazırlanmış işlemler (appState precondition, izin hatası, yetersiz bakiye) aynalanmış ledger'da beklenen hata kodunu veriyor. |
| S4 | Ağ durumu | `fetchLastBlock` verisinden `networkState` JSON'u kurulup `Protocol_state_precondition_unsatisfied` ve `Valid_while_precondition_unsatisfied` doğru tetikleniyor. |

Spike çıktısı: `spikes/` klasöründe çalışan scriptler + `SPIKE_RESULTS.md` (her spike için sonuç, karşılaşılan sorunlar, Yaklaşım A/B kararı).

## 6. Açıklama katmanı
- Her hata kodu için bir `Explainer`: `{ code, title, explain(ctx) → { summary, expected, actual, likelyCause, fix } }`.
- `ctx` şunları içerir: ilgili account update, zincirden çekilen hesap durumu, işlemdeki precondition değerleri, ağ durumu.
- Örnek (`Account_app_state_precondition_unsatisfied`): "AU #2 (`MyContract.update()`), appState[3] için `5` bekliyordu, zincirde `7` var. İşlemi oluşturduktan sonra başka bir işlem bu state'i değiştirmiş olabilir. Çözüm: işlemi güncel state ile yeniden oluşturun ya da precondition'ı gevşetin."
- `Cancelled` hataları asıl hatanın altında gruplanır.
- Faz 2'de AI açıklaması bu yapılandırılmış çıktının üstüne eklenir (şablonların yerine geçmez).

## 7. Teknoloji
- **Dil:** TypeScript (strict).
- **Runtime:** Node `>=22.19.5` (o1js 3.1.0 gereksinimi).
- **o1js:** `3.1.0` (tam sürüm sabitlenir, `^` kullanılmaz).
- **Monorepo:** pnpm workspaces.
- **Test:** vitest.
- **Web:** Next.js (App Router). Simülasyon sunucu tarafında (route handler) çalışır, o1js WASM tarayıcıya yüklenmez (MVP için).
- **Ağ uç noktaları:** Yapılandırılabilir. Mainnet/devnet GraphQL ve archive URL'leri resmi Mina/o1Labs dokümanlarından alınmalı ve `config` dosyasında tutulmalı. Kod içine gömülmemeli.

## 8. Repo yapısı
```
mina-sim/
├─ packages/
│  ├─ core/          # simülasyon motoru (parse, fetch, mirror, preflight, apply, explain, diff)
│  │  ├─ src/
│  │  │  ├─ parse.ts
│  │  │  ├─ fetch.ts
│  │  │  ├─ mirror.ts        # Yaklaşım A seed işlemi
│  │  │  ├─ preflight.ts     # nonce, actionState, provedState, receiptChainHash
│  │  │  ├─ apply.ts
│  │  │  ├─ explain/         # kod başına bir explainer
│  │  │  ├─ diff.ts
│  │  │  └─ index.ts         # simulate(tx, opts)
│  │  └─ test/
│  │     └─ fixtures/        # bilinçli olarak düşen ve geçen işlemler
│  ├─ cli/
│  └─ web/
├─ spikes/
│  └─ SPIKE_RESULTS.md
├─ docs/
│  └─ PRD.md                 # bu doküman
└─ CLAUDE.md
```

## 9. Fazlar ve milestone'lar

| Faz | Süre | Teslim | Kabul |
|---|---|---|---|
| **0: Spike** | 2-3 gün | S1-S4 + `SPIKE_RESULTS.md` | Yaklaşım A/B kararı verilmiş |
| **1: Core** | 2 hafta | `simulate()`, mirror, preflight, apply, 39 hata kodunun tamamı için explainer, diff | Fixture testleri yeşil |
| **2: CLI** | 3-4 gün | `mina-sim check`, `--json`, çıkış kodları | CI örneği (GitHub Actions) çalışıyor |
| **3: Web** | 1-1,5 hafta | Yapıştır → ağaç + sonuç + açıklama + diff | Devnet'te gerçek işlemlerle demo |
| **4: Doğrulama** | 3-4 gün | Gerçek mainnet işlemlerinden test seti, uyum raporu | %95+ uyum |
| **— Grant başvurusu** | | Builder Grant başvurusu (demo + repo + uyum raporu) | |
| **5: MCP** (sonra) | 1 hafta | `simulate_transaction`, `explain_failure` tool'ları | Claude Code'dan çağrılabiliyor |
| **6: Zincirden hash ile yükleme** (sonra) | — | İşlem hash'i → JSON (public archive/explorer API) | — |

## 10. Riskler ve açık sorular
- **R1 (yüksek):** OCaml ledger imza doğruluyorsa Yaklaşım A çöker → B'ye geçilir, süre ~1 hafta uzar.
- **R2:** nonce/actionState normalizasyonu sonucu yanıltabilir. Raporda açıkça işaretlenmeli ve golden testlerle doğrulanmalı.
- **R3:** Proof doğrulanmadığı için "proof geçersiz" senaryoları yakalanmaz (ör. eski VK ile üretilmiş proof). En azından VK hash karşılaştırması yapılabilir: işlemdeki proof'un ait olduğu VK ile zincirdeki VK uyuşuyor mu?
- **R4:** Mina upgrade'leri (Mesa gibi) ledger mantığını ve limitleri değiştirebilir. Her o1js sürümü için uyum testi.
- **R5:** Token hesapları ve çoklu tokenId'li işlemler. Fixture setinde mutlaka bulunmalı.
- **Açık soru:** Web'de simülasyon sunucu tarafında mı kalacak, yoksa ileride tarayıcıda (WASM) mı çalışacak? MVP için sunucu.
- **Açık soru:** Lisans (MIT mi Apache-2.0 mı). Grant gereksinimlerine bakılmalı.

## 11. Test stratejisi
- **Fixture üretimi:** LocalBlockchain'de bilinçli olarak her hata kodunu tetikleyen işlemler üret, JSON'larını ve beklenen kodları `fixtures/` altına kaydet.
- **Golden testler:** Her fixture için `simulate()` sonucu beklenen kod + explainer çıktısı.
- **Uyum testleri:** Devnet'te gerçekten gönderilmiş, başarılı ve başarısız işlemler. Gönderim öncesi alınan durum ile simülasyon sonucu, zincirdeki gerçek sonuçla karşılaştırılır.
- **Regresyon:** o1js sürümü yükseltildiğinde tüm set tekrar koşulur.

---

# Claude Code için çalışma talimatları

1. **Önce Faz 0 (Spike).** `spikes/` altında S1-S4'ü yaz ve çalıştır. Sonuçları `SPIKE_RESULTS.md`'ye yaz ve **dur, kullanıcıya rapor ver.** Yaklaşım A/B kararı kullanıcı onayıyla verilir.
2. **Varsayımları doğrula.** Bu dokümandaki o1js bulguları 3.1.0 paket kaynağından çıkarıldı. Kod yazmadan önce `node_modules/o1js/dist/node/lib/mina/v1/` altındaki `local-blockchain.js`, `transaction-validation.js`, `errors.js` ve `fetch.d.ts` dosyalarına kendin bak.
3. **o1js sürümünü sabitle** (`3.1.0`). Node sürümünü `.nvmrc`'ye yaz.
4. **Ağ uç noktalarını uydurma.** Resmi dokümandan al, config'e koy. Bulamazsan kullanıcıya sor.
5. **Normalizasyonları gizleme.** Ledger kopyasında değiştirilen her şey sonuç raporunda görünmeli.
6. **UI'ya Faz 3'ten önce başlama.** Önce core ve testler.
7. **Her fazın sonunda** kısa bir özet yaz: ne yapıldı, ne kaldı, karşılaşılan sorunlar.
