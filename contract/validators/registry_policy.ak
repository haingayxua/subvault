// Import dictionary để đọc danh sách token mint.
use aiken/collection/dict
// Import danh sách để lọc và kiểm tra output/input.
use aiken/collection/list
// Import khóa xác minh của provider.
use aiken/crypto.{VerificationKeyHash}
// Import hàm tạo địa chỉ script và kiểu credential.
use cardano/address
use cardano/address.{VerificationKey}
// Import các hàm đọc asset và flatten value.
use cardano/assets.{
  PolicyId, Value, flatten, from_asset, lovelace_of, quantity_of, tokens,
  without_lovelace,
}
// Import datum inline, input và transaction.
use cardano/transaction.{
  InlineDatum, Output, OutputReference, Transaction, find_input,
}
// Import hàm tạo tên CIP68.
use subvault/cip68
// Import quy tắc dùng chung.
use subvault/rules
// Import redeemer registry.
use subvault/types.{MintRegistry, RegistryMintRedeemer, RegistrySpendRedeemer, UpdateRegistry}

// Validator registry được tham số hóa bằng seed UTxO nên policy ID là duy nhất
// (One-Shot NFT thực thụ). Validator đóng vai trò oracle lưu số đếm thành viên.
validator registry_policy(
  // Provider phải ký giao dịch khởi tạo.
  provider: VerificationKeyHash,
  // Tên asset của registry token.
  registry_token_name: ByteArray,
  // Seed UTxO bắt buộc bị tiêu khi mint registry.
  seed: OutputReference,
  // Phí tối thiểu phải trả cho provider mỗi lần spend oracle; chặn griefing
  // bằng native script rác (xem handler spend).
  base_fee: Int,
) {
  // Nhánh mint chỉ tạo registry token đúng một lần từ seed.
  mint(
    redeemer: RegistryMintRedeemer,
    policy_id: PolicyId,
    transaction: Transaction,
  ) {
    // Redeemer MintRegistry không mang dữ liệu.
    let MintRegistry = redeemer
    // Đọc danh sách token được mint/burn trong policy hiện tại.
    let own_tokens = tokens(transaction.mint, policy_id) |> dict.to_pairs
    // Registry chỉ được phép mint đúng một token duy nhất với số lượng 1.
    expect [Pair(name, quantity)] = own_tokens
    // Địa chỉ của chính validator registry.
    let registry_address = address.from_script(policy_id)
    // Tìm đúng một output registry gửi về chính địa chỉ script này.
    let registry_outputs = list.filter(transaction.outputs, fn(output) {
      output.address == registry_address
        && quantity_of(output.value, policy_id, registry_token_name) == 1
    })
    // Bắt buộc có đúng một output registry.
    expect [registry_output] = registry_outputs
    // Datum registry chỉ lưu số đếm dưới dạng Int.
    expect InlineDatum(datum_data) = registry_output.datum
    expect count: Int = datum_data
    and {
      // Tên token minted phải khớp tham số.
      name == registry_token_name,
      // Số lượng mint phải đúng 1.
      quantity == 1,
      // Provider phải ký transaction khởi tạo.
      list.has(transaction.extra_signatories, provider),
      // Seed UTxO bắt buộc bị tiêu để bảo đảm one-shot.
      list.any(transaction.inputs, fn(input) { input.output_reference == seed }),
      // Số đếm khởi tạo là 1.
      count == 1,
      // Output chỉ chứa ADA và đúng một registry asset.
      without_lovelace(registry_output.value)
        == from_asset(policy_id, registry_token_name, 1),
      // Registry output phải giữ tối thiểu số ADA được yêu cầu.
      lovelace_of(registry_output.value) >= rules.minimum_vault_lovelace,
    }
  }

  // Nhánh spend cập nhật số đếm registry như một oracle tách biệt.
  spend(
    datum_opt: Option<Int>,
    redeemer: RegistrySpendRedeemer,
    output_reference: OutputReference,
    transaction: Transaction,
  ) {
    // Redeemer UpdateRegistry không mang dữ liệu.
    let UpdateRegistry = redeemer
    // UTxO registry bắt buộc có datum số đếm.
    expect Some(count) = datum_opt
    // Tìm chính input đang bị tiêu.
    expect Some(own_input) = find_input(transaction.inputs, output_reference)
    // Địa chỉ registry chính là địa chỉ của input.
    let registry_address = own_input.output.address
    // Tìm output tiếp tục giữ nguyên toàn bộ non-lovelace assets và địa chỉ.
    // without_lovelace rẻ hơn flatten/policies+tokens cho cùng phép kiểm tra.
    let own_assets = without_lovelace(own_input.output.value)
    let continuing_outputs = list.filter(transaction.outputs, fn(output) {
      output.address == registry_address
        && without_lovelace(output.value) == own_assets
    })
    // Bắt buộc có đúng một output tiếp tục.
    expect [continuing_output] = continuing_outputs
    // Đọc số đếm mới từ output.
    expect InlineDatum(next_data) = continuing_output.datum
    expect next_count: Int = next_data
    // Tính tổng ADA trả cho credential của provider trong transaction.
    // Đây là lớp chống griefing: registry spend không kiểm chứng được policy
    // của cặp token được mint (subscription policy phụ thuộc ngược lại vào
    // registry policy ID nên không tham số hóa chéo được), kẻ xấu có thể
    // mint cặp cùng tên bằng native script. Bắt buộc trả ít nhất base_fee
    // cho provider khiến việc nhảy số/spam oracle tốn 10 ADA mỗi lần.
    let provider_paid = lovelace_to_credential(
      transaction.outputs,
      provider,
    )
    and {
      // Số đếm chỉ được tăng đúng một đơn vị.
      next_count == count + 1,
      // ADA của registry không được giảm.
      lovelace_of(continuing_output.value)
        >= lovelace_of(own_input.output.value),
      // Việc tăng số đếm chỉ hợp lệ khi transaction mint cặp thành viên mới
      // tương ứng với số đếm hiện tại, tránh việc tự ý tăng số đếm.
      member_pair_minted(transaction.mint, count),
      // Chống griefing miễn phí: phải trả tối thiểu base_fee cho provider.
      provider_paid >= base_fee,
    }
  }

  // Từ chối mọi entrypoint khác ngoài mint/spend registry.
  else(_) {
    fail
  }
}

// Kiểm tra transaction mint đúng cặp CIP68 reference/user cho member ID.
fn member_pair_minted(mint: Value, member_id: Int) -> Bool {
  // Tạo tên reference và user mong đợi từ member ID.
  let reference = cip68.reference_name(cip68.member_name(member_id))
  let user = cip68.user_name(cip68.member_name(member_id))
  // Flatten mint đúng một lần rồi dùng lại cho mọi phép kiểm tra phía dưới.
  let minted = flatten(mint)
  // Tìm các mint reference token đúng tên và số lượng.
  let reference_mints = list.filter(minted, fn(asset) {
    asset.2nd == reference && asset.3rd == 1
  })
  when reference_mints is {
    // Nếu có đúng một reference mint, kiểm tra user token cùng policy và
    // policy đó chỉ mint đúng cặp token này (không mint thêm token rác).
    [reference_mint] ->
      list.length(
        list.filter(minted, fn(asset) { asset.1st == reference_mint.1st }),
      ) == 2
        && list.any(minted, fn(asset) {
          asset.1st == reference_mint.1st
            && asset.2nd == user
            && asset.3rd == 1
        })
    // Nhiều hoặc không có reference mint đều không hợp lệ.
    _ -> False
  }
}

// Cộng lovelace của mọi output gửi tới credential khóa xác minh cho trước.
fn lovelace_to_credential(
  outputs: List<Output>,
  recipient: VerificationKeyHash,
) -> Int {
  // Duyệt đệ quy từng output.
  when outputs is {
    // Không có output thì tổng bằng 0.
    [] -> 0
    // Cộng ADA của output phù hợp với tổng phần còn lại.
    [output, ..rest] ->
      (
        if output.address.payment_credential
          == VerificationKey(recipient) {
          lovelace_of(output.value)
        } else {
          0
        }
      )
        + lovelace_to_credential(rest, recipient)
  }
}
