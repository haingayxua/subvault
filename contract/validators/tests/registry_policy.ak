// Import khóa xác minh provider.
use aiken/crypto.{VerificationKeyHash}
// Import hàm tạo địa chỉ từ khóa xác minh và script.
use cardano/address
// Import các hàm tạo và gộp asset.
use cardano/assets.{PolicyId, from_asset, from_lovelace, merge}
// Import tham chiếu output và transaction.
use cardano/transaction.{OutputReference, Transaction}
// Import các hàm mocktail để xây transaction registry.
use mocktail.{
  complete, mint, mock_policy_id, mock_pub_key_hash, mock_utxo_ref,
  mocktail_tx, required_signer_hash, tx_in, tx_in_inline_datum, tx_out,
  tx_out_inline_datum,
}
// Import validator registry đang được kiểm thử.
use registry_policy as registry_script
// Import hàm tạo tên CIP68.
use subvault/cip68
// Import quy tắc dùng chung.
use subvault/rules
// Import redeemer registry.
use subvault/types.{
  MintRegistry, RegistryMintRedeemer, RegistrySpendRedeemer, UpdateRegistry,
}

// Tên registry token dùng trong test.
const registry_token_name = #"5355425641554c542d494e444558"
// Phí chống griefing dùng trong test (trùng cấu hình off-chain).
const base_fee = 10_000_000

// Tạo transaction registry mô phỏng với seed, số đếm và chữ ký tùy chọn.
fn registry_transaction(
  policy_id: PolicyId,
  provider: VerificationKeyHash,
  input_seed: OutputReference,
  count: Int,
  signed_by_provider: Bool,
) -> Transaction {
  // Datum registry chỉ là số đếm dạng Int.
  let datum: Data = count
  // Xây transaction với input seed, mint, output registry và chữ ký.
  mocktail_tx()
    |> tx_in(
        True,
        input_seed.transaction_id,
        input_seed.output_index,
        from_lovelace(5_000_000),
        address.from_verification_key(provider),
      )
    |> mint(True, 1, policy_id, registry_token_name)
    |> tx_out(
        True,
        address.from_script(policy_id),
        merge(
          from_lovelace(rules.minimum_vault_lovelace),
          from_asset(policy_id, registry_token_name, 1),
        ),
      )
    |> tx_out_inline_datum(True, datum)
    |> required_signer_hash(signed_by_provider, provider)
    |> complete()
}

// Chạy validator registry với transaction và redeemer mẫu.
fn run_registry(
  policy_id: PolicyId,
  provider: VerificationKeyHash,
  seed: OutputReference,
  transaction: Transaction,
) -> Bool {
  // Tạo redeemer MintRegistry không mang dữ liệu.
  let redeemer: RegistryMintRedeemer = MintRegistry
  // Gọi entrypoint mint của registry policy với tham số seed.
  registry_script.registry_policy.mint(
    provider,
    registry_token_name,
    seed,
    base_fee,
    redeemer,
    policy_id,
    transaction,
  )
}

// Kiểm tra registry mint chấp nhận seed và ghi lại số đếm.
test registry_mint_accepts_seed_and_records_count() {
  // Tạo provider, policy và seed mẫu.
  let provider = mock_pub_key_hash(1)
  let policy_id = mock_policy_id(0)
  let seed = mock_utxo_ref(2, 0)
  // Chạy transaction có đúng seed, số đếm 1 và chữ ký provider.
  run_registry(
    policy_id,
    provider,
    seed,
    registry_transaction(policy_id, provider, seed, 1, True),
  )
}

// Kiểm tra registry mint từ chối seed không được tiêu.
test registry_mint_rejects_seed_not_spent() {
  // Tạo provider, policy và hai seed khác nhau.
  let provider = mock_pub_key_hash(1)
  let policy_id = mock_policy_id(0)
  let redeemer_seed = mock_utxo_ref(2, 0)
  let other_input = mock_utxo_ref(3, 0)
  // Kỳ vọng transaction tiêu input khác thì bị từ chối.
  !run_registry(
    policy_id,
    provider,
    redeemer_seed,
    registry_transaction(
      policy_id,
      provider,
      other_input,
      1,
      True,
    ),
  )
}

// Kiểm tra registry mint yêu cầu chữ ký provider.
test registry_mint_requires_provider_signature() {
  // Tạo provider, policy và seed mẫu.
  let provider = mock_pub_key_hash(1)
  let policy_id = mock_policy_id(0)
  let seed = mock_utxo_ref(2, 0)
  // Kỳ vọng transaction không có chữ ký provider bị từ chối.
  !run_registry(
    policy_id,
    provider,
    seed,
    registry_transaction(policy_id, provider, seed, 1, False),
  )
}

// Kiểm tra registry mint từ chối số đếm khởi tạo khác 1.
test registry_mint_rejects_wrong_initial_count() {
  // Tạo provider, policy và seed mẫu.
  let provider = mock_pub_key_hash(1)
  let policy_id = mock_policy_id(0)
  let seed = mock_utxo_ref(2, 0)
  // Kỳ vọng datum khởi tạo 2 bị từ chối.
  !run_registry(
    policy_id,
    provider,
    seed,
    registry_transaction(policy_id, provider, seed, 2, True),
  )
}

// Tham chiếu UTxO registry dùng trong các test spend.
fn registry_reference() -> OutputReference {
  mock_utxo_ref(4, 0)
}

// Xây transaction spend registry với số đếm và cặp token tùy chọn.
fn registry_spend_transaction(
  policy_id: PolicyId,
  membership_policy: PolicyId,
  provider: VerificationKeyHash,
  count: Int,
  next_count: Int,
  mint_pair_for: Option<Int>,
  keep_registry_token: Bool,
  provider_paid: Int,
) -> Transaction {
  // Địa chỉ registry script.
  let registry_address = address.from_script(policy_id)
  // Tham chiếu input registry.
  let reference = registry_reference()
  // Giá trị input gồm ADA và registry token.
  let input_value =
    merge(
      from_lovelace(rules.minimum_vault_lovelace),
      from_asset(policy_id, registry_token_name, 1),
    )
  // Output giữ hoặc bỏ registry token tùy test.
  let output_value =
    if keep_registry_token {
      merge(
        from_lovelace(rules.minimum_vault_lovelace),
        from_asset(policy_id, registry_token_name, 1),
      )
    } else {
      from_lovelace(rules.minimum_vault_lovelace)
    }
  // Transaction cơ bản với input registry và datum Int.
  let base =
    mocktail_tx()
      |> tx_in(
          True,
          reference.transaction_id,
          reference.output_index,
          input_value,
          registry_address,
        )
      |> tx_in_inline_datum(True, count)
  // Mint cặp CIP68 nếu test yêu cầu.
  let with_mints =
    when mint_pair_for is {
      Some(member_id) ->
        base
          |> mint(
              True,
              1,
              membership_policy,
              cip68.reference_name(cip68.member_name(member_id)),
            )
          |> mint(
              True,
              1,
              membership_policy,
              cip68.user_name(cip68.member_name(member_id)),
            )
      None -> base
    }
  // Thêm output registry với số đếm kế tiếp và khoản trả cho provider.
  with_mints
    |> tx_out(True, registry_address, output_value)
    |> tx_out_inline_datum(True, next_count)
    |> tx_out(
        True,
        address.from_verification_key(provider),
        from_lovelace(provider_paid),
      )
    |> complete()
}

// Chạy entrypoint spend của registry với số đếm hiện tại.
fn run_registry_spend(
  _policy_id: PolicyId,
  _membership_policy: PolicyId,
  count: Int,
  transaction: Transaction,
) -> Bool {
  // Redeemer UpdateRegistry không mang dữ liệu.
  let redeemer: RegistrySpendRedeemer = UpdateRegistry
  // Gọi spend với tham số validator và datum registry hiện tại.
  registry_script.registry_policy.spend(
    mock_pub_key_hash(1),
    registry_token_name,
    mock_utxo_ref(2, 0),
    base_fee,
    Some(count),
    redeemer,
    registry_reference(),
    transaction,
  )
}

// Kiểm tra spend chấp nhận tăng số đếm và mint cặp thành viên tương ứng.
test registry_spend_accepts_increment_with_member_pair() {
  // Policy registry và membership riêng biệt.
  let policy_id = mock_policy_id(0)
  let membership_policy = mock_policy_id(1)
  // Kỳ vọng số đếm 1 -> 2 với cặp token của thành viên 1.
  run_registry_spend(
    policy_id,
    membership_policy,
    1,
    registry_spend_transaction(
      policy_id,
      membership_policy,
      mock_pub_key_hash(1),
      1,
      2,
      Some(1),
      True,
      base_fee,
    ),
  )
}

// Kiểm tra spend từ chối cập nhật khi không mint cặp thành viên.
test registry_spend_rejects_missing_member_pair() {
  // Policy registry và membership riêng biệt.
  let policy_id = mock_policy_id(0)
  let membership_policy = mock_policy_id(1)
  // Kỳ vọng transaction không mint cặp bị từ chối.
  !run_registry_spend(
    policy_id,
    membership_policy,
    1,
    registry_spend_transaction(
      policy_id,
      membership_policy,
      mock_pub_key_hash(1),
      1,
      2,
      None,
      True,
      base_fee,
    ),
  )
}

// Kiểm tra spend từ chối tăng số đếm nhảy cóc.
test registry_spend_rejects_skipped_count() {
  // Policy registry và membership riêng biệt.
  let policy_id = mock_policy_id(0)
  let membership_policy = mock_policy_id(1)
  // Kỳ vọng 1 -> 3 bị từ chối dù cặp token hợp lệ.
  !run_registry_spend(
    policy_id,
    membership_policy,
    1,
    registry_spend_transaction(
      policy_id,
      membership_policy,
      mock_pub_key_hash(1),
      1,
      3,
      Some(1),
      True,
      base_fee,
    ),
  )
}

// Kiểm tra spend từ chối cặp thành viên không khớp số đếm hiện tại.
test registry_spend_rejects_pair_for_wrong_member() {
  // Policy registry và membership riêng biệt.
  let policy_id = mock_policy_id(0)
  let membership_policy = mock_policy_id(1)
  // Kỳ vọng cặp của thành viên 2 không dùng được cho số đếm 1.
  !run_registry_spend(
    policy_id,
    membership_policy,
    1,
    registry_spend_transaction(
      policy_id,
      membership_policy,
      mock_pub_key_hash(1),
      1,
      2,
      Some(2),
      True,
      base_fee,
    ),
  )
}

// Kiểm tra spend từ chối khi registry token bị mất.
test registry_spend_rejects_registry_token_loss() fail {
  // Policy registry và membership riêng biệt.
  let policy_id = mock_policy_id(0)
  let membership_policy = mock_policy_id(1)
  // Validator phải fail khi không còn output registry hợp lệ.
  let result =
    run_registry_spend(
      policy_id,
      membership_policy,
      1,
      registry_spend_transaction(
        policy_id,
        membership_policy,
        mock_pub_key_hash(1),
        1,
        2,
        Some(1),
        False,
        base_fee,
      ),
    )
  if result {
    fail @"registry token loss was accepted"
  } else {
    True
  }
}

// Kiểm tra spend từ chối tăng số đếm miễn phí (chặn griefing bằng token rác).
test registry_spend_rejects_free_griefing_without_provider_payment() {
  // Policy registry và membership riêng biệt.
  let policy_id = mock_policy_id(0)
  let membership_policy = mock_policy_id(1)
  // Cặp token đúng nhưng provider nhận 0 ADA thì bị từ chối.
  !run_registry_spend(
    policy_id,
    membership_policy,
    1,
    registry_spend_transaction(
      policy_id,
      membership_policy,
      mock_pub_key_hash(1),
      1,
      2,
      Some(1),
      True,
      0,
    ),
  )
}

// Kiểm tra spend từ chối khi provider trả thiếu base_fee một lovelace.
test registry_spend_rejects_underpaid_provider_fee() {
  // Policy registry và membership riêng biệt.
  let policy_id = mock_policy_id(0)
  let membership_policy = mock_policy_id(1)
  // Thiếu 1 lovelace so với base_fee thì bị từ chối.
  !run_registry_spend(
    policy_id,
    membership_policy,
    1,
    registry_spend_transaction(
      policy_id,
      membership_policy,
      mock_pub_key_hash(1),
      1,
      2,
      Some(1),
      True,
      base_fee - 1,
    ),
  )
}
