# Preprod transaction evidence

Tệp này được tạo tự động bởi integration test. Không điền hash giả hoặc hash
từ giao dịch không thuộc dự án.

| Giao dịch | TxHash | Fee (lovelace) | ExUnits (mem/cpu) | Ghi chú |
| --- | --- | ---: | ---: | --- |
| initializeRegistry | ceb7d68c246cfbd4663b1f637b9ae30d7d96c079c93ff1143f6103754a42dd0e | 566375 | 175848/55020717 | Seed one-shot |
| subscribe | 8baf307cf7b1cc38f8f54cf5e4061b6044070fcfb4049ca90b7e0c291e16367c | 646162 | 919865/314182165 | Đúng 10 ADA kỳ 1 |
| topUp | b67943bc917d7514bbba65a9fea73d374bf7e118c09b145d13cb12083b74ee32 | 472233 | 320814/104024889 | Không đổi datum |
| cancel | 61ce6a3cc7c3b12c09f377d93cb456ad9e24109ccde03c98e738ed46441d0a8b | 478343 | 412877/121204578 | Burn cặp 100/222 |
| chargeOnTime | bc9f7c4b2bbde75510231015acf44309fc7ddde9977da5100b66f08f19adfaba | 585708 | 1110694/418406344 | Có ít nhất một lần chạm tier giảm giá |
| collectSingle | 044b46a2b327c354e2dc9420ba96046fa21d2a6ac389ba4c5727a7b8ee14e6b0 | 581819 | 1071224/395452521 | Subscribe rồi collect đúng 1 vault |
| chargeLate | _chờ xác nhận_ | _chờ xác nhận_ | _chờ xác nhận_ | Chỉ thu 1 kỳ |
| batchCollect | 0d4ef25f09aec17df3618712c109a064b2c0525a8e8ae7a7c0d44f3cccd012d7 | 784897 | 3118218/1173574412 | Chính xác 3 vault |

Cập nhật lần cuối: 2026-12-14T15:08:21.204Z
