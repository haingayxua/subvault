<div align="center">

  ![Subvault Logo](data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzIiIGhlaWdodD0iNjEiIHZpZXdCb3g9IjAgMCAzMiA2MSI+PHBhdGggZD0iTTQgMGMwIDAgMCAwIDAgMCAwIDUuNCAwLjYgMCAwLjYgMSAwIDAgMiw2LjggMiw2LjggMSAwLjYgMS4yIDEuMi0xLjIgMi4yLTEuMi0yLjIgMS4yLTEuNiAyLjIgMS42LTEuNi0yLjIgMS42LTEuNi0yLjIgMS42LTEuNi0yLjIgMS42LTEuNi0yLjIgMS42LTEuNi0yLjIgMS42LTEuNi0Mi4yIDIuMi0xLjIgMi4yLTEuNi0yLjIgMS42QzQgNCA0IDBoMXoiIGZpbGw9InJvdW5kIiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS13aWR0aD0iMiIvPjwvc3ZnPg==)

  <h1 style="margin: 0.5em 0;">Subvault</h1>
  <p style="margin: 0.5em 0; color: #666;">Ứng dụng quản lý đăng ký theo chu kỳ trên Cardano Preprod</p>

</div>

# Subvault

**Subvault** là ứng dụng quản lý đăng ký theo chu kỳ trên Cardano Preprod. Dự án kết hợp Next.js, MeshJS và smart contract Aiken để lưu số dư của từng thành viên trong vault on-chain, phát hành membership token theo chuẩn CIP-68 và cho phép provider thu phí theo từng chu kỳ hoặc theo lô.

> **Trạng thái dự án:** Giai đoạn demo/testnet. Smart contract có thể build và kiểm tra bằng Aiken, nhưng các luồng giao dịch cần được xác minh đầy đủ trên Preprod trước khi sử dụng cho môi trường production.

---

## Mục lục

1. [Tính năng](#tính-năng)
2. [Công nghệ](#công-nghệ)
3. [Kiến trúc](#kiến-trúc)
4. [Yêu cầu](#yêu-cầu)
5. [Cài đặt nhanh](#cài-đặt-nhanh)
6. [Cấu hình môi trường](#cấu-hình-môi-trường)
7. [Chạy ứng dụng](#chạy-ứng-dụng)
8. [Luồng sử dụng](#luồng-sử-dụng)
9. [Thiết kế smart contract](#thiết-kế-smart-contract)
10. [Kiểm thử](#kiểm-thử)
11. [Các lệnh có sẵn](#các-lệnh-có-sẵn)
12. [Triển khai](#triển-khai)
13. [Cấu trúc thư mục](#cấu-trúc-thư-mục)
14. [Bảo mật](#bảo-mật)
15. [Khắc phục sự cố](#khắc-phục-sự-cố)
16. [Giới hạn hiện tại](#giới-hạn-hiện-tại)

---

## Tính năng

### Cổng thành viên

- Kết nối ví Cardano hỗ trợ CIP-30.
- Đăng ký membership và tạo vault on-chain.
- Xem số dư, tier, số chu kỳ đã thanh toán và thời điểm thu phí kế tiếp.
- Nạp thêm ADA vào vault hiện có.
- Hủy membership và nhận lại số dư còn lại.
- Nhận và quản lý CIP-68 `#222` user token.

### Bảng điều khiển provider

- Khởi tạo registry bằng một UTxO seed one-shot.
- Theo dõi toàn bộ vault trên script address.
- Lọc vault theo trạng thái: active, due hoặc insufficient.
- Thu phí từng vault hoặc thu phí hàng loạt các vault đủ điều kiện.
- Xem tổng ADA đang được giữ trong các vault.
- Chỉ cho phép provider wallet đã cấu hình thực hiện các thao tác quản trị.

### Tích hợp Cardano

- Chạy trên Cardano Preprod (`networkId = 0`).
- Sử dụng Plutus V3 và Aiken `v1.1.24`.
- Tạo và kiểm tra transaction bằng MeshJS.
- Đọc trạng thái vault, protocol parameters và UTxO qua Demeter (Blockfrost port).
- Xác minh transaction hash qua API server-side sau khi submit.
- Tính min-UTxO cho output tiếp tục dựa trên protocol parameters hiện tại.
- Yêu cầu ví có collateral và UTxO ADA thuần để xây transaction.

---

## Công nghệ

| Thành phần | Công nghệ |
| --- | --- |
| Frontend | Next.js 16, React 19, TypeScript |
| Styling | Tailwind CSS 4 |
| Cardano SDK | MeshJS Core/Transaction |
| Smart contract | Aiken, Plutus V3 |
| Provider/API | Demeter Blockfrost port (Preprod), fallback Blockfrost.io |
| Package manager | Bun 1.4.5 |
| Test | Jest 30, Aiken tests |
| Wallet interface | CIP-30 |

---

## Kiến trúc

```text
Browser / CIP-30 wallet
        |
        | connect, sign, submit
        v
Next.js App Router
        |
        +-- src/components/subvault-app.tsx
        |     Giao diện member/provider và trạng thái transaction
        |
        +-- src/actions/subvault.ts
        |     Lớp action gọi transaction builder
        |
        +-- src/txbuilders/subvault.txbuilder.ts
        |     API cấp cao cho subscribe/top-up/cancel/charge
        |
        +-- src/lib/cardano/subscriptions.ts
        |     Đọc vault, tạo datum/redeemer và xây transaction
        |
        +-- src/lib/cardano/config.ts
              Tải blueprint, tham số hóa script và cấu hình provider
        |
        v
Demeter/Blockfrost Preprod <----> Cardano Preprod
        |
        v
/api/preprod/transactions/[hash]
Xác minh transaction đã được block
```

### Dữ liệu on-chain

- **Registry token:** Được mint một lần bởi registry policy (one-shot).
- **Policy ID của registry:** Được tham số hóa bằng seed UTxO, nên chỉ tồn tại một registry token duy nhất cho mỗi seed.
- **Registry UTxO:** Lợi tại địa chỉ của registry script và giữ datum là số đếm thành viên kế tiếp (kiểu `Int`).
- **Membership vault:** Chứa CIP-68 `#100` reference token và inline datum.
- **User token:** Holder nhận CIP-68 `#222` user token để xác định quyền sở hữu.
- **Datum vault:** Chỉ lưu: `member_id`, `paid_cycles`, `next_charge_at`, `name` và `image`. Tier và discount được tính off-chain từ `paid_cycles`, không còn lưu trong datum.
- **Provider configuration:** Address, registry policy ID, chu kỳ và phí gốc được nhúng vào script khi build deployment.
- **Script witness:** Sử dụng CIP-33 reference scripts khi đã cấu hình `REGISTRY_REFERENCE_UTXO` / `SUBSCRIPTION_REFERENCE_UTXO` (thay inline script), giảm khoảng 35-40% phí transaction có spend/mint/withdraw. Reference UTxO do provider deploy một lần bằng `deployReferenceScripts` và được loại khỏi danh sách UTxO dùng làm funding trong mọi builder.

---

## Yêu cầu

- Bun `1.4.5` hoặc tương thích.
- Aiken `v1.1.24`.
- Một ví Cardano hỗ trợ CIP-30 và cấu hình Preprod.
- Một Demeter Blockfrost port key (khuyến nghị) hoặc Blockfrost project ID cho Cardano Preprod.
- ADA testnet để trả phí transaction và collateral.
- Trình duyệt hiện đại với ví extension được cài đặt.

> **Lưu ý quan trọng:** Dự án không yêu cầu nhập seed phrase hoặc private key vào ứng dụng web.

---

## Cài đặt nhanh

```bash
# 1. Cài dependencies
bun install

# 2. Tạo file cấu hình local
cp .env.example .env.local

# 3. Cập nhật các biến bắt buộc trong .env.local

# 4. Kiểm tra smart contract
bun run contracts:check

# 5. Build contract và đồng bộ blueprint vào public/contracts
bun run contracts:build

# 6. Chạy development server
bun run dev
```

Mở `http://localhost:3000`.

> Nếu `cp` không khả dụng trên shell đang dùng, hãy sao chép thủ công `.env.example` thành `.env.local`.

---

## Cấu hình môi trường

Tạo `.env.local` ở thư mục gốc. **Không commit file này.**

| Biến | Bắt buộc | Phạm vi | Mô tả |
| --- | --- | --- | --- |
| `APP_WALLET_ADDRESS` | Có | Server/client | Địa chỉ payment address của provider trên Preprod. Địa chỉ này được dùng để tham số hóa registry policy và subscription validator. |
| `REGISTRY_SEED_UTXO` | Có | Server/client | Seed UTxO dạng `<64-hex-tx-hash>#<output-index>`, là một UTxO pure-ADA do provider wallet kiểm soát và chưa bị tiêu. Seed được nhúng vào registry policy để đảm bảo one-shot. |
| `NEXT_PUBLIC_REGISTRY_SEED_UTXO` | Không* | Client | Bản public của seed UTxO. Nên đặt cùng giá trị với `REGISTRY_SEED_UTXO` để client và server tính ra cùng policy ID. |
| `NEXT_PUBLIC_APP_WALLET_ADDRESS` | Không* | Client | Bản public của provider address. Có thể dùng thay `APP_WALLET_ADDRESS` trong runtime browser; nên đặt cùng giá trị để tránh lệch cấu hình. |
| `NEXT_PUBLIC_BLOCKFROST_PREPROD_PROJECT_ID` | Không* | Client | Project ID mà MeshJS dùng trong browser để đọc Preprod khi không dùng Demeter. Đây là cấu hình public, không phải credential bí mật. |
| `BLOCKFROST_PREPROD_PROJECT_ID` | Khuyến nghị | Server | Project ID dùng cho API xác minh transaction. Ưu tiên được đọc bởi route server-side. |
| `BLOCKFROST_API_KEY` | Không | Server | Tên biến fallback cũ cho Blockfrost. Chỉ dùng nếu chưa cấu hình biến Preprod riêng. |
| `DEMETER_API_KEY` | Khuyến nghị | Server/client | API key của Blockfrost port trên Demeter (Preprod). Khi có biến này, app dùng Demeter thay cho Blockfrost.io: key được đưa vào làm first label của host (`https://{key}.cardano-preprod.blockfrost-m1.dmtr.host/api/v0`) vì MeshJS không gửi header khi dùng base URL tùy chỉnh. |
| `NEXT_PUBLIC_DEMETER_API_KEY` | Không* | Client | Bản public của Demeter key để browser dùng cùng port. Nên đặt cùng giá trị với `DEMETER_API_KEY` (Demeter cho phép gọi trực tiếp từ browser). |
| `BLOCKFROST_API_BASE_URL` | Không | Server/client | Base URL Blockfrost-compatible tùy chỉnh (ưu tiên cao nhất nếu đặt). |
| `REGISTRY_REFERENCE_UTXO` | Không | Server/client | CIP-33 reference UTxO chứa registry script, dạng `<txHash>#<index>`. Tạo bằng `deployReferenceScripts` của provider. |
| `SUBSCRIPTION_REFERENCE_UTXO` | Không | Server/client | CIP-33 reference UTxO chứa subscription script. Dùng cho spend/mint/withdraw/certificate thay inline script, giảm ~37% phí các giao dịch có script witness. |
| `NEXT_PUBLIC_REGISTRY_REFERENCE_UTXO` / `NEXT_PUBLIC_SUBSCRIPTION_REFERENCE_UTXO` | Không* | Client | Bản public của hai reference UTxO phía trên. |
| `APP_MNEMONIC` | Chỉ test tích hợp | Server/test | Mnemonic của ví Preprod có tiền. Chỉ cung cấp qua biến process khi chạy integration test. |
| `RUN_CARDANO_INTEGRATION_TESTS` | Chỉ test tích hợp | Test | Đặt `true` để bật các test gửi transaction thật. |

*\* `APP_WALLET_ADDRESS` hoặc `NEXT_PUBLIC_APP_WALLET_ADDRESS` phải tồn tại.*

### Ví dụ cấu hình tối thiểu

```dotenv
APP_WALLET_ADDRESS="addr_test1..."
NEXT_PUBLIC_APP_WALLET_ADDRESS="addr_test1..."
NEXT_PUBLIC_BLOCKFROST_PREPROD_PROJECT_ID="preprod..."
BLOCKFROST_PREPROD_PROJECT_ID="preprod..."
REGISTRY_SEED_UTXO="<64-hex-tx-hash>#0"
NEXT_PUBLIC_REGISTRY_SEED_UTXO="<64-hex-tx-hash>#0"
# Demeter Blockfrost port (khuyến nghị thay Blockfrost.io):
DEMETER_API_KEY="dmtr_..."
NEXT_PUBLIC_DEMETER_API_KEY="dmtr_..."
# CIP-33 reference scripts (điền sau khi provider deploy):
REGISTRY_REFERENCE_UTXO="<64-hex-tx-hash>#0"
NEXT_PUBLIC_REGISTRY_REFERENCE_UTXO="<64-hex-tx-hash>#0"
SUBSCRIPTION_REFERENCE_UTXO="<64-hex-tx-hash>#1"
NEXT_PUBLIC_SUBSCRIPTION_REFERENCE_UTXO="<64-hex-tx-hash>#1"
```

> **Chọn seed trước khi build/deploy.** Policy ID của registry phụ thuộc seed, nên đổi seed đồng nghĩa với một deployment mới. Sau khi registry được khởi tạo, seed đã bị tiêu và không thể dùng lại.

> **Provider address phải có payment credential kiểu verification key.** Address script-based không được hỗ trợ cho provider payment key.

### Quy tắc về biến public

- `NEXT_PUBLIC_*` được đưa vào bundle của browser và không được coi là secret.
- **Không đặt mnemonic, private key hoặc credential bí mật** trong biến `NEXT_PUBLIC_*`.
- `BLOCKFROST_PREPROD_PROJECT_ID` chỉ được dùng ở server khi có thể.
- Browser vẫn cần một project ID để MeshJS đọc chain; nếu chính sách bảo mật yêu cầu ẩn hoàn toàn project ID, cần thêm proxy/API riêng cho các request Blockfrost.

---

## Chạy ứng dụng

### Development

```bash
bun run dev
```

### Production build

```bash
bun run contracts:build
bun run build
bun run start
```

Ứph ứng mặc định chạy tại `http://localhost:3000`.

### Kết nối ví

1. Cài một ví hỗ trợ CIP-30.
2. Chuyển ví sang Cardano Preprod.
3. Mở Subvault và chọn **Connect wallet**.
4. Xác nhận kết nối trong ví.
5. Với tài khoản provider, kết nối đúng địa chỉ đã cấu hình trong `APP_WALLET_ADDRESS`.

Ứng dụng kiểm tra network ID và yêu cầu `networkId = 0`. CIP-30 không phân biệt Preprod với Preview; người dùng cần tự xác nhận wallet đang ở Preprod.

---

## Luồng sử dụng

### 1. Khởi tạo registry

Chỉ provider wallet được cấu hình mới có thể khởi tạo registry:

1. Kết nối provider wallet.
2. Mở tab **Provider**.
3. Chọn **Initialize registry**.
4. Ví ký transaction.
5. Transaction tiêu seed UTxO đã cấu hình trong `REGISTRY_SEED_UTXO` và mint registry token.
6. Registry UTxO được gửi tới địa chỉ registry script với datum `Int` bắt đầu từ `1` (member ID kế tiếp).

Sau khi registry được tạo, giao diện chuyển sang trạng thái sẵn sàng.

### 2. Đăng ký membership

1. Kết nối member wallet.
2. Chọn **Subscribe to a plan**.
3. Nhập budget ADA.
4. Ký transaction trong ví.

Transaction processes:
- Tiêu registry input;
- Tăng member ID;
- Mint cặp CIP-68 `#100`/`#222`;
- Tạo vault với inline datum;
- Gửi user token tới owner;
- Trả phí tối thiểu cho provider.

> **Vault phải giữ tối thiểu 2 ADA.** Phí chu kỳ đầu là 10 ADA; phần còn lại của budget được giữ trong vault để phục vụ các chu kỳ kế tiếp.

### 3. Nạp tiền (Top-up)

1. Chọn membership trong cổng thành viên.
2. Mở **Top up**.
3. Nhập số ADA.
4. Ký transaction.

> **Địa chỉ bất kỳ có thể nạp thêm vào vault**; owner không cần là người nạp.

### 4. Hủy membership

1. Chọn membership mà wallet đang sở hữu.
2. Mở **Cancel**.
3. Ký transaction bằng wallet sở hữu user token.
4. Validator burn cả reference token và user token.
5. ADA còn lại trong vault được hoàn trả cho owner.

### 5. Thu phí

Provider có thể thu phí theo hai cách:

- **Collect:** thu một vault đã đến hạn.
- **Batch collect:** thu tất cả vault có trạng thái `due`.

Mỗi lần charge chỉ xử lý đúng một chu kỳ, kể cả khi vault đã quá hạn nhiều chu kỳ. Validator kiểm tra:

- Transaction nằm trong validity window hợp lệ.
- Vault datum chuyển sang trạng thái kế tiếp đúng.
- Số dư còn lại không thấp hơn min-UTxO.
- Provider nhận đúng phí của chu kỳ.
- Batch payment khớp tổng phí của tất cả vault trong transaction.

### 6. Tier và giảm giá

| Số chu kỳ đã trả | Tier | Phí chu kỳ kế tiếp | Giảm giá |
| --- | --- | --- | --- |
| 0–2 | Bronze | 10 ADA | 0% |
| 3–5 | Silver | 9 ADA | 10% |
| 6 trở lên | Gold | 8 ADA | 20% |

Tier được tính từ `paid_cycles` trong datum và được cập nhật sau mỗi charge.

---

## Thiết kế smart contract

### Registry policy

File: `contract/validators/registry_policy.ak`

- Nhận provider payment key hash, registry token name, seed `OutputReference` và `base_fee` làm tham số.
- Handler `mint` chỉ mint đúng một registry token, yêu cầu provider ký, yêu cầu seed UTxO thực sự được tiêu và ghi datum `Int` khởi tạo bằng `1`.
- Handler `spend` là oracle cập nhật số đếm: số đếm phải tăng đúng `+1`, output tiếp tục nằm tại địa chỉ registry, giữ nguyên token và phải có cặp CIP-68 `#100`/`#222` tương ứng được mint trong cùng transaction.
- Handler `spend` yêu cầu transaction trả ít nhất `base_fee` cho provider để chống griefing: vì subscription policy phụ thuộc ngược vào registry policy ID nên không tham số hóa chéo để kiểm chứng policy của cặp token được mint, kẻ xấu có thể mint cặp cùng tên bằng native script — bắt buộc trả phí khiến mỗi lần nhảy số thứ tự thành viên tốn 10 ADA.
- Registry output phải có tối thiểu 2 ADA và chỉ chứa ADA cùng registry token.

### Subscription validator

File: `contract/validators/subscription.ak`

Validator xử lý các entrypoint:

- `mint`: mint cặp token CIP-68 khi subscribe và burn cặp khi cancel.
- `spend`: xử lý TopUp, Charge và Cancel của member vault.
- `withdraw`: kích hoạt batch collection bằng zero-withdrawal.
- `publish`: đăng ký reward credential của script.

Các redeemer chính:

- `MintPair` / `BurnPair` (mint)
- `TopUp`, `Charge`, `Cancel` (spend)
- `BatchCollect` (withdraw; redeemer nhận dạng `Data` thô)

Tối ưu batch/spend:

- Datum vào `spend` là `Data` thô: chỉ TopUp giải mã CIP68. Charge chỉ ràng buộc credential của script với zero-withdrawal (toàn bộ kiểm tra member/datum/phí nằm ở handler `withdraw`), nên chi phí spend/Charge rất thấp.
- `valid_batch` duyệt input/output song song đúng một vòng O(N): validity range đọc một lần, mỗi vault đọc tokens/`paid_cycles` đúng một lần và so sánh toàn bộ `Value` kỳ vọng trực tiếp. Off-chain `chargeVaults` sắp xếp vaults theo `(txHash, outputIndex)` — đúng thứ tự ledger sắp xếp inputs — để output tiếp tục khớp đúng thứ tự tương đối.

Registry oracle dùng redeemer riêng: `MintRegistry` cho handler `mint` và `UpdateRegistry` cho handler `spend`.

### CIP-68

File: `contract/lib/subvault/cip68.ak`

- Reference token dùng prefix `000643b0` (`#100`).
- User token dùng prefix `000de140` (`#222`).
- Asset name có dạng `Member #<id>`.
- Reference token nằm trong vault và user token thuộc về owner.
- Khi cancel, cả hai token phải được burn theo cặp khớp nhau.

### Quy tắc nghiệp vụ

File: `contract/lib/subvault/rules.ak`

- Chu kỳ: 10 phút.
- Validity window tối đa cho charge: 2 phút.
- Số dư tối thiểu của vault: 2 ADA.
- Charge chỉ được thực hiện khi validity range bắt đầu từ hoặc sau deadline.
- Datum kế tiếp phải cập nhật đúng số chu kỳ, due time, tier và discount.
- Batch payment phải bằng tổng phí của các vault được xử lý.

---

## Kiểm thử

### Unit test và contract test

```bash
bun run test
bun run contracts:check
```

Jest mặc định không gửi transaction thật. Aiken test chạy các kiểm tra cho datum, CIP-68, registry policy, redeemer và rule nghiệp vụ.

### Kiểm tra định dạng contract

```bash
cd contract
aiken fmt --check
```

### Integration test trên Preprod

Các test trong `src/tests/mesh.test.ts` bị skip mặc định. Để chạy toàn bộ:

```bash
$env:RUN_CARDANO_INTEGRATION_TESTS = "true"
$env:APP_MNEMONIC = "..."
bun run test:preprod
```

Hoặc trên Bash:

```bash
RUN_CARDANO_INTEGRATION_TESTS=true \
APP_MNEMONIC="..." \
bun run test:preprod
```

Integration test thực hiện các giao dịch thật:

- initialize registry;
- subscribe;
- top-up;
- cancel;
- charge đúng hạn ở mức Silver (9 ADA);
- charge quá hạn chỉ một chu kỳ;
- batch collect chính xác 3 vault.

> **Lưu ý quan trọng:** Các case charge phải chờ chu kỳ 10 phút; case charge quá hạn thêm 11 phút.

Chạy từng case bằng tên test (PowerShell):

```powershell
$env:RUN_CARDANO_INTEGRATION_TESTS = "true"
$env:APP_MNEMONIC = "..."
bun run test:preprod:case "subscribes to a vault"
bun run test:preprod:case "tops up a vault"
bun run test:preprod:case "cancels a vault"
bun run test:preprod:case "charges one vault on time"
bun run test:preprod:case "collects one newly subscribed vault"
bun run test:preprod:case "charges one overdue vault"
bun run test:preprod:case "charges exactly three due vaults"
```

Test tự tạo dữ liệu cần thiết cho case khi chưa có vault phù hợp. Mỗi giao dịch được xác nhận trên chain rồi ghi txhash, fee và tổng ExUnits vào [`test-results/preprod-txhashes.json`](./test-results/preprod-txhashes.json). Báo cáo Markdown tương ứng tại [`test-results/preprod-txhashes.md`](./test-results/preprod-txhashes.md). Chạy `bun run test-results:report` để tái tạo Markdown từ JSON.

**Yêu cầu cho test vial:**

- Lìm trên Preprod.
- Có đủ ADA cho fees và collateral.
- Có vault phù hợp cho từng bước.
- **Không được dùng** làm ví production.

> **Không đặt mnemonic** trong `.env.example`, `.env.local`, source code hoặc commit history.

### Bằng chứng nộp bài

Các TxHash dưới đây phải được tạo bằng `RUN_CARDANO_INTEGRATION_TESTS=true` trên Preprod và phải khớp với commit được nộp. **Không điền hash giả hoặc hash từ giao dịch không thuộc dự án.** Tệp nguồn của bằng chứng là [`test-results/preprod-txhashes.json`](./test-results/preprod-txhashes.json).

| Giao dịch | TxHash | Fee (lovelace) | ExUnits (mem/cpu) | Ghi chú |
| --- | --- | --- | --- | --- |
| Initialize registry | c148bc711860c7d11471d0391a6639a1e3544010c162ec2b5692a515b5377184 | 333910 | 157615/52701122 | Seed one-shot |
| Subscribe | 46dda0458885b21bca8bd2e964fed8a7767327347abf01b91902afb7544cde2b | 413567 | 878730/311295571 | Đúng 10 ADA kỳ 1 |
| TopUp | 739761893f7fc30f3118a4c1043494f9b67fc79ffd5ffccc82ca40529f16763e | 304589 | 295274/102162069 | Không đổi datum |
| Cancel | ffd851f68e1dec1f32b087d59d63ca5c9bde5495578d646ee0ab112ab7e7943f | 310413 | 383505/118439141 | Burn cặp 100/222 |
| Charge đúng hạn | cf97ca7a6d5a9d12bb26464777a8c5804bd2df8ec72f5e1b92af925a4b86ab0c | 324728 | 456320/177542418 | Có ít nhất một lần chạm tier giảm giá |
| Charge quá hạn | 9a70e686baad49cb20083eede002c115b44f61f5525630168c5402dbe8353aa3 | 322770 | 436801/166004585 | Chỉ thu 1 kỳ |
| Batch Collect | 9275095ddd1e891947d1dc778451c2eb1c640d166b26f66360e821bfcff50c4f | 401052 | 1096517/424764577 | Chính xác 3 vault |

Sau khi chạy test, fee được lấy từ transaction info và ExUnits được tổng hợp từ endpoint redeemers của Blockfrost. Bảng trên phải được cập nhật từ báo cáo JSON/Markdown trước khi nộp.

---

## Các lệnh có sẵn

| Lệnh | Mô tả |
| --- | --- |
| `bun run dev` | Chạy Next.js development server. |
| `bun run build` | Build ứng dụng production. |
| `bun run start` | Chạy production build. |
| `bun run lint` | Chạy ESLint cho `src` và `scripts`. |
| `bun run test` | Chạy Jest. |
| `bun run test:preprod` | Chạy toàn bộ integration test Preprod. |
| `bun run test:preprod:case "<tên test>"` | Chạy một case Preprod. |
| `bun run test-results:report` | Tạo Markdown từ JSON bằng chứng. |
| `bun run contracts:check` | Chạy Aiken checks/tests. |
| `bun run contracts:build` | Build Aiken blueprint và copy sang `public/contracts/plutus.json`. |

---

## Triển khai

### 1. Chuẩn bị

- Build contract bằng đúng compiler Aiken `v1.1.24`.
- Cấu hình provider address trên Preprod.
- Cung cấp Demeter Blockfrost port key (hoặc Blockfrost project ID) cho browser và server.
- Đảm bảo `public/contracts/plutus.json` được tạo trước khi build Next.js.

### 2. Biến môi trường production

Tối thiểu:

```dotenv
APP_WALLET_ADDRESS="addr_test1..."
NEXT_PUBLIC_APP_WALLET_ADDRESS="addr_test1..."
NEXT_PUBLIC_BLOCKFROST_PREPROD_PROJECT_ID="preprod..."
BLOCKFROST_PREPROD_PROJECT_ID="preprod..."
```

**Không đặt `APP_MNEMONIC`** trong môi trường production nếu không cần chạy integration test.

### 3. Deploy tự động bằng GitHub Actions

Workflow [deploy-vercel.yml](./.github/workflows/deploy-vercel.yml) chạy lint, test và deploy production mỗi khi có commit được push lên nhánh `main`. Có thể chạy thủ công từ tab **Actions** bằng **Run workflow**.

Trên GitHub, mở **Settings > Secrets and variables > Actions** và tạo các repository secrets sau:

| Secret | Giá trị |
| --- | --- |
| `VERCEL_TOKEN` | Token từ Vercel Account Settings |
| `VERCEL_ORG_ID` | Team ID hoặc User ID của project Vercel |
| `VERCEL_PROJECT_ID` | Project ID của project Vercel |

Các biến runtime của ứng dụng phải được cấu hình trong Vercel Project Environment (Production), không cần thêm chúng vào GitHub Actions secrets.

### 4. Build và chạy

```bash
bun install --frozen-lockfile
bun run contracts:build
bun run build
bun run start
```

### 5. Khởi tạo on-chain

Sau khi deploy:

1. Kết nối provider wallet đúng địa chỉ.
2. Mở dashboard provider.
3. Khởi tạo registry.
4. Xác nhận transaction trên explorer hoặc API xác minh.
5. Chỉ sau đó mở chức năng subscribe cho thành viên.

---

## Cấu trúc thư mục

```text
.
├ contract/
│   ├── lib/subvault/
│   │   ├── cip68.ak              # Tên và prefix CIP-68
│   │   ├── rules.ak              # Rule phí, tier, datum và thời gian
│   │   └── types.ak              # Kiểu datum/redeemer
│   ├── validators/
│   │   ├── registry_policy.ak    # Registry one-shot + oracle số đếm
│   │   ├── subscription.ak       # Validator subscription/vault
│   │   └── tests/                # Aiken tests
│   ├── aiken.toml                # Cấu hình Aiken và dependencies
│   └── plutus.json               # Blueprint build ra
├ public/contracts/
│   └── plutus.json               # Blueprint dùng bởi browser
├ scripts/
│   └── sync-blueprint.ts         # Copy blueprint vào public
├ src/
│   ├── actions/                  # Action gọi transaction builder
│   ├── adapters/                 # Adapter chung cho MeshTxBuilder
│   ├── app/
│   │   ├── api/preprod/          # API xác minh transaction
│   │   ├── layout.tsx
│   │   └── page.tsx
│   ├── components/
│   │   └── subvault-app.tsx      # Giao diện chính
│   ├── constants/                # Cấu hình runtime/test
│   ├── lib/cardano/              # Provider, deployment và vault logic
│   ├── tests/                    # Jest và integration tests
│   ├── txbuilders/               # Transaction API cấp cao
│   └── types/                    # Kiểu TypeScript
├ .env.example
├ next.config.ts
├ package.json
└ tsconfig.json
```

---

## Bảo mật

- **Không commit `.env.local`, mnemonic, seed phrase hoặc private key.**
- **Không dùng ví production** để chạy integration test.
- Luôn kiểm tra network Preprod trước khi ký.
- Provider wallet là tài khoản có quyền khởi tạo registry và thu phí.
- Browser chỉ nhận địa chỉ public và project ID public; transaction vẫn phải được ví ký.
- Server route xác minh transaction bằng provider (Demeter/Blockfrost) nhưng không thay thế validation của smart contract.
- Nếu credential đã từng được commit hoặc chia sẻ, hãy **rotate/revoke credential ngay lập tức** và xóa khỏi lịch sử repository theo quy trình bảo mật phù hợp.
- **Không giả định transaction thành công chỉ vì ví đã submit**; hãy chờ confirmation và kiểm tra transaction hash.

---

## Khắc phục sự cố

### Missing provider credentials (Demeter / Blockfrost)

Đảm bảo ít nhất một trong các biến sau tồn tại (thứ tự ưu tiên: base URL tùy chỉnh → Demeter key → Blockfrost project ID):

- `BLOCKFROST_API_BASE_URL`
- `DEMETER_API_KEY` / `NEXT_PUBLIC_DEMETER_API_KEY` (Demeter Blockfrost port)
- `NEXT_PUBLIC_BLOCKFROST_PREPROD_PROJECT_ID`
- `BLOCKFROST_PREPROD_PROJECT_ID`
- `BLOCKFROST_API_KEY`

Khởi động lại development server sau khi thay đổi `.env.local`.

### Aiken blueprint is missing

Chạy:

```bash
bun run contracts:build
```

Đảm bảo `public/contracts/plutus.json` tồn tại.

### No CIP-30 wallet found

- Cài ví hỗ trợ CIP-30.
- Reload trang sau khi cài extension.
- Kiểm tra extension đã được bật trong trình duyệt.

### Connect a testnet wallet

Chuyển ví sang Preprod. Nếu ví hỗ trợ nhiều network, hãy chọn Testnet/Preprod trước khi connect lại.

### A pure-ADA collateral UTxO is required

Tạo collateral UTxO trong ví hoặc bật chế độ collateral theo hướng dẫn của ví. **Collateral không nên chứa native token khác.**

### No UTxOs found

Ví cần có ít nhất một UTxO ADA để trả phí và tạo transaction.

### Blockfrost has not indexed it yet

Transaction đã submit nhưng chưa được index. Chờ vài giây rồi thử xác minh lại. **Không submit lại transaction với cùng nội dung nếu chưa chắc chắn transaction đã thất bại.**

### Provider actions unavailable

Đảm bảo địa chỉ wallet đang kết nối trùng với `APP_WALLET_ADDRESS`/`NEXT_PUBLIC_APP_WALLET_ADDRESS`.

---

## Giới hạn hiện tại

- **Chỉ hỗ trợ Cardano Preprod**; chưa cấu hình mainnet.
- Không có backend database hoặc persistence ngoài Cardano.
- Không có cơ chế recovery tự động cho transaction pending.
- **Project ID của browser vẫn cần được public** để MeshJS đọc chain.
- Luồng giao dịch cần được kiểm thử end-to-end trên Preprod trước khi coi là production-ready.
- README không thay thế audit smart contract hoặc review bảo mật chuyên sâu.

---