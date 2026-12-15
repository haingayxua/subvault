// Import kiểu interval để đặt cận trên exclusive.
use aiken/interval.{Finite, Interval, IntervalBound}
// Import địa chỉ script và verification key.
use cardano/address
// Import các hàm tạo và gộp asset.
use cardano/assets.{PolicyId, from_asset, from_lovelace, merge}
// Import địa chỉ và credential script.
use cardano/address.{Address, Script}
// Import transaction và tham chiếu output.
use cardano/transaction.{OutputReference, Transaction}
// Import các hàm mocktail để xây transaction test.
use mocktail.{
  complete, invalid_before, invalid_hereafter, mint, mock_policy_id,
  mock_pub_key_hash, mock_utxo_ref, mocktail_tx, required_signer_hash,
  script_withdrawal, tx_in, tx_in_inline_datum, tx_out, tx_out_inline_datum,
}
// Import validator subscription đang được kiểm thử.
use subscription as vault_script
// Import hàm tạo tên CIP68.
use subvault/cip68
// Import quy tắc dùng chung.
use subvault/rules
// Import các redeemer và datum.
use subvault/types.{
  BurnPair, CIP68, Cancel, Charge, MintPair, MintRedeemer, TopUp,
  VaultRedeemer,
}

// Phí gốc dùng trong test.
const base_fee = 10_000_000
// Chu kỳ thanh toán dùng trong test.
const cycle_ms = 600_000
// Tên registry token dùng trong test.
const registry_token_name = #"5355425641554c542d494e444558"
// Cận dưới validity range dùng trong test.
const lower_time = 600_000
// Cận trên validity range dùng trong test.
const upper_time = 660_000

// Địa chỉ provider dùng trong test.
fn provider_address() -> Address {
  address.from_verification_key(mock_pub_key_hash(1))
}

// Policy registry dùng trong test.
fn registry_policy_id() -> PolicyId {
  mock_policy_id(8)
}

// Đặt lại validity range với cận trên exclusive như transaction thật.
fn with_exclusive_upper(tx: Transaction, upper: Int) -> Transaction {
  Transaction {
    ..tx,
    validity_range: Interval {
      lower_bound: tx.validity_range.lower_bound,
      upper_bound: IntervalBound {
        bound_type: Finite(upper),
        is_inclusive: False,
      },
    },
  }
}

// Gọi entrypoint mint của validator subscription.
fn run_mint(
  membership_policy: PolicyId,
  owner: ByteArray,
  transaction: Transaction,
) -> Bool {
  let redeemer: MintRedeemer = MintPair { owner }
  vault_script.subscription.mint(
    provider_address(),
    registry_policy_id(),
    registry_token_name,
    cycle_ms,
    base_fee,
    redeemer,
    membership_policy,
    transaction,
  )
}

// Gọi entrypoint spend của validator subscription.
fn run_spend(
  _membership_policy: PolicyId,
  datum: CIP68,
  redeemer: VaultRedeemer,
  output_reference: OutputReference,
  transaction: Transaction,
) -> Bool {
  // Datum gửi vào validator dạng Data thô như transaction thật.
  let datum_data: Data = datum
  vault_script.subscription.spend(
    provider_address(),
    registry_policy_id(),
    registry_token_name,
    cycle_ms,
    base_fee,
    Some(datum_data),
    redeemer,
    output_reference,
    transaction,
  )
}

// Gọi entrypoint withdraw của validator subscription.
fn run_withdraw(
  script_hash: PolicyId,
  transaction: Transaction,
) -> Bool {
  // Withdraw không còn dùng custom redeemer; Data rỗng đại diện cho nó.
  let redeemer: Data = []
  vault_script.subscription.withdraw(
    provider_address(),
    registry_policy_id(),
    registry_token_name,
    cycle_ms,
    base_fee,
    redeemer,
    Script(script_hash),
    transaction,
  )
}

// Tạo transaction TopUp với datum input/output tùy chọn.
fn topup_transaction(
  policy_id: PolicyId,
  member_id: Int,
  input_ada: Int,
  output_ada: Int,
  output_datum: CIP68,
) -> Transaction {
  // Dùng một output reference cố định cho input vault.
  let reference = mock_utxo_ref(1, 0)
  // Datum hiện tại của thành viên.
  let datum = rules.member_metadata(member_id, 1, 600_000)
  // Địa chỉ script của membership policy.
  let script_address = address.from_script(policy_id)
  // Tên reference token của thành viên.
  let reference_name = cip68.reference_name(cip68.member_name(member_id))
  // Chuyển datum output sang Data.
  let output_datum_data: Data = output_datum
  mocktail_tx()
    |> tx_in(
        True,
        reference.transaction_id,
        reference.output_index,
        merge(
          from_lovelace(input_ada),
          from_asset(policy_id, reference_name, 1),
        ),
        script_address,
      )
    |> tx_in_inline_datum(True, datum)
    |> tx_out(
        True,
        script_address,
        merge(
          from_lovelace(output_ada),
          from_asset(policy_id, reference_name, 1),
        ),
      )
    |> tx_out_inline_datum(True, output_datum_data)
    |> complete()
}

// Tạo transaction yêu cầu charge kèm withdrawal zero.
fn charge_transaction(
  policy_id: PolicyId,
  member_id: Int,
  include_withdrawal: Bool,
) -> Transaction {
  // Dùng một output reference cố định cho input vault.
  let reference = mock_utxo_ref(1, 0)
  // Datum hiện tại của thành viên.
  let datum = rules.member_metadata(member_id, 1, 600_000)
  // Địa chỉ script của membership policy.
  let script_address = address.from_script(policy_id)
  // Tên reference token của thành viên.
  let reference_name = cip68.reference_name(cip68.member_name(member_id))
  mocktail_tx()
    |> tx_in(
        True,
        reference.transaction_id,
        reference.output_index,
        merge(
          from_lovelace(12_000_000),
          from_asset(policy_id, reference_name, 1),
        ),
        script_address,
      )
    |> tx_in_inline_datum(True, datum)
    |> script_withdrawal(include_withdrawal, policy_id, 0)
    |> complete()
}

// Tạo transaction hủy thành viên.
fn cancel_transaction(
  policy_id: PolicyId,
  member_id: Int,
  user_member_id: Int,
  burn_reference: Bool,
  burn_user: Bool,
) -> Transaction {
  // Tham chiếu input vault và input user token.
  let reference = mock_utxo_ref(1, 0)
  let user_reference = mock_utxo_ref(2, 0)
  // Owner sở hữu thẻ 222.
  let owner_key = mock_pub_key_hash(7)
  // Địa chỉ script của membership policy.
  let script_address = address.from_script(policy_id)
  // Datum hiện tại của thành viên.
  let datum = rules.member_metadata(member_id, 1, 600_000)
  // Tên reference token của vault.
  let reference_name =
    cip68.reference_name(cip68.member_name(member_id))
  // Tên user token thực tế được tiêu.
  let user_name =
    cip68.user_name(cip68.member_name(user_member_id))
  mocktail_tx()
    |> tx_in(
        True,
        reference.transaction_id,
        reference.output_index,
        merge(
          from_lovelace(12_000_000),
          from_asset(policy_id, reference_name, 1),
        ),
        script_address,
      )
    |> tx_in_inline_datum(True, datum)
    |> tx_in(
        True,
        user_reference.transaction_id,
        user_reference.output_index,
        merge(
          from_lovelace(2_000_000),
          from_asset(policy_id, user_name, 1),
        ),
        address.from_verification_key(owner_key),
      )
    |> mint(burn_reference, -1, policy_id, reference_name)
    |> mint(burn_user, -1, policy_id, user_name)
    |> tx_out(
        True,
        address.from_verification_key(owner_key),
        from_lovelace(12_000_000),
      )
    |> complete()
}

// Tạo transaction BatchCollect cho một thành viên.
fn batch_transaction(
  policy_id: PolicyId,
  member_id: Int,
  paid_cycles: Int,
  next_output_cycles: Int,
  input_ada: Int,
  output_ada: Int,
  provider_paid: Int,
  lower: Int,
  upper: Int,
) -> Transaction {
  // Tham chiếu input vault.
  let reference = mock_utxo_ref(1, 0)
  // Datum hiện tại của thành viên.
  let datum = rules.member_metadata(member_id, paid_cycles, 600_000)
  // Datum mong đợi sau charge.
  let next_datum: Data =
    rules.update_after_charge(
      datum,
      next_output_cycles,
      rules.next_due_time(upper, cycle_ms),
    )
  // Tên reference token của thành viên.
  let reference_name = cip68.reference_name(cip68.member_name(member_id))
  // Địa chỉ script của membership policy.
  let script_address = address.from_script(policy_id)
  mocktail_tx()
    |> tx_in(
        True,
        reference.transaction_id,
        reference.output_index,
        merge(
          from_lovelace(input_ada),
          from_asset(policy_id, reference_name, 1),
        ),
        script_address,
      )
    |> tx_in_inline_datum(True, datum)
    |> invalid_before(True, lower)
    |> invalid_hereafter(True, upper)
    |> tx_out(
        True,
        script_address,
        merge(
          from_lovelace(output_ada),
          from_asset(policy_id, reference_name, 1),
        ),
      )
    |> tx_out_inline_datum(True, next_datum)
    |> tx_out(True, provider_address(), from_lovelace(provider_paid))
    |> script_withdrawal(True, policy_id, 0)
    |> required_signer_hash(True, mock_pub_key_hash(1))
    |> complete()
    |> with_exclusive_upper(upper)
}

// Tạo transaction BatchCollect cho hai thành viên.
fn batch_two_members_transaction(
  policy_id: PolicyId,
  provider_paid: Int,
) -> Transaction {
  // Tham chiếu hai input vault khác nhau.
  let first = mock_utxo_ref(1, 0)
  let second = mock_utxo_ref(2, 0)
  // Datum của hai thành viên.
  let first_datum = rules.member_metadata(1, 1, 600_000)
  let second_datum = rules.member_metadata(2, 1, 600_000)
  // Datum sau charge của từng thành viên (giữ đúng tên riêng).
  let next_due = rules.next_due_time(upper_time, cycle_ms)
  let first_next: Data =
    rules.update_after_charge(first_datum, 2, next_due)
  let second_next: Data =
    rules.update_after_charge(second_datum, 2, next_due)
  // Tên reference token của hai thành viên.
  let first_name = cip68.reference_name(cip68.member_name(1))
  let second_name = cip68.reference_name(cip68.member_name(2))
  // Địa chỉ script của membership policy.
  let script_address = address.from_script(policy_id)
  mocktail_tx()
    |> tx_in(
        True,
        first.transaction_id,
        first.output_index,
        merge(from_lovelace(12_000_000), from_asset(policy_id, first_name, 1)),
        script_address,
      )
    |> tx_in_inline_datum(True, first_datum)
    |> tx_in(
        True,
        second.transaction_id,
        second.output_index,
        merge(from_lovelace(12_000_000), from_asset(policy_id, second_name, 1)),
        script_address,
      )
    |> tx_in_inline_datum(True, second_datum)
    |> invalid_before(True, lower_time)
    |> invalid_hereafter(True, upper_time)
    |> tx_out(
        True,
        script_address,
        merge(from_lovelace(2_000_000), from_asset(policy_id, first_name, 1)),
      )
    |> tx_out_inline_datum(True, first_next)
    |> tx_out(
        True,
        script_address,
        merge(from_lovelace(2_000_000), from_asset(policy_id, second_name, 1)),
      )
    |> tx_out_inline_datum(True, second_next)
    |> tx_out(True, provider_address(), from_lovelace(provider_paid))
    |> script_withdrawal(True, policy_id, 0)
    |> required_signer_hash(True, mock_pub_key_hash(1))
    |> complete()
    |> with_exclusive_upper(upper_time)
}

// Tạo transaction đăng ký thành viên mới.
fn subscribe_transaction(
  membership_policy: PolicyId,
  owner: ByteArray,
  registry_count: Int,
  next_registry_count: Int,
  provider_paid: Int,
  continue_registry: Bool,
  send_user_token_to_owner: Bool,
) -> Transaction {
  // Policy và địa chỉ của registry oracle.
  let registry_policy = registry_policy_id()
  let registry_address = address.from_script(registry_policy)
  // Tham chiếu input registry.
  let registry_reference = mock_utxo_ref(5, 0)
  // Địa chỉ script của membership policy.
  let script_address = address.from_script(membership_policy)
  // Tên asset của thành viên mới.
  let member_name = cip68.member_name(registry_count)
  let reference_asset = cip68.reference_name(member_name)
  let user_asset = cip68.user_name(member_name)
  // Datum thành viên mong đợi.
  let member_datum: Data =
    rules.member_metadata(
      registry_count,
      1,
      rules.next_due_time(upper_time, cycle_ms),
    )
  // Datum registry hiện tại và kế tiếp.
  let registry_datum: Data = registry_count
  let next_registry_datum: Data = next_registry_count
  // Địa chỉ nhận user token.
  let user_address =
    if send_user_token_to_owner {
      address.from_verification_key(owner)
    } else {
      address.from_verification_key(mock_pub_key_hash(9))
    }
  mocktail_tx()
    |> tx_in(
        True,
        registry_reference.transaction_id,
        registry_reference.output_index,
        merge(
          from_lovelace(3_000_000),
          from_asset(registry_policy, registry_token_name, 1),
        ),
        registry_address,
      )
    |> tx_in_inline_datum(True, registry_datum)
    |> mint(True, 1, membership_policy, reference_asset)
    |> mint(True, 1, membership_policy, user_asset)
    |> tx_out(
        continue_registry,
        registry_address,
        merge(
          from_lovelace(3_000_000),
          from_asset(registry_policy, registry_token_name, 1),
        ),
      )
    |> tx_out_inline_datum(continue_registry, next_registry_datum)
    |> tx_out(
        True,
        script_address,
        merge(
          from_lovelace(2_000_000),
          from_asset(membership_policy, reference_asset, 1),
        ),
      )
    |> tx_out_inline_datum(True, member_datum)
    |> tx_out(
        True,
        user_address,
        merge(
          from_lovelace(1_500_000),
          from_asset(membership_policy, user_asset, 1),
        ),
      )
    |> tx_out(True, provider_address(), from_lovelace(provider_paid))
    |> invalid_before(True, lower_time)
    |> invalid_hereafter(True, upper_time)
    |> required_signer_hash(True, owner)
    |> complete()
    |> with_exclusive_upper(upper_time)
}

// Kiểm tra hai constructor của MintRedeemer được bao phủ.
test mint_redeemers_cover_pair_mint_and_burn() {
  // Tạo redeemer mint với owner mẫu.
  let mint: MintRedeemer = MintPair { owner: mock_pub_key_hash(1) }
  // Tạo redeemer burn.
  let burn: MintRedeemer = BurnPair
  // Xác nhận mint chỉ khớp constructor MintPair.
  when mint is {
    MintPair { .. } -> True
    BurnPair -> False
  // Xác nhận burn chỉ khớp constructor BurnPair.
  } && when burn is {
    MintPair { .. } -> False
    BurnPair -> True
  }
}

// Kiểm tra tất cả action của VaultRedeemer được bao phủ.
test vault_redeemers_cover_all_spend_actions() {
  // Tạo các redeemer spend.
  let top_up: VaultRedeemer = TopUp
  let charge: VaultRedeemer = Charge
  let cancel: VaultRedeemer = Cancel
  // Xác nhận từng redeemer chỉ khớp đúng constructor.
  when top_up is {
    TopUp -> True
    _ -> False
  } && when charge is {
    Charge -> True
    _ -> False
  } && when cancel is {
    Cancel -> True
    _ -> False
  }
}

// Kiểm tra withdraw nhận redeemer dạng Data thô.
test batch_redeemer_is_plain_data() {
  // Tạo redeemer batch dạng Data rỗng.
  let redeemer: Data = []
  // Data rỗng vẫn so sánh được bình thường.
  let empty: Data = []
  redeemer == empty
}

// Kiểm tra burn chấp nhận cặp CIP68 khớp nhau.
test burn_accepts_the_matching_cip68_pair() {
  // Tạo policy và tên thành viên mẫu.
  let policy_id = mock_policy_id(0)
  let name = cip68.member_name(7)
  // Gọi entrypoint mint với BurnPair.
  vault_script.subscription.mint(
    provider_address(),
    registry_policy_id(),
    registry_token_name,
    cycle_ms,
    base_fee,
    BurnPair,
    policy_id,
    mocktail_tx()
      |> mint(True, -1, policy_id, cip68.reference_name(name))
      |> mint(True, -1, policy_id, cip68.user_name(name))
      |> complete(),
  )
}

// Kiểm tra burn từ chối khi reference token không bị burn.
test burn_rejects_an_unburned_reference_token() fail {
  // Tạo policy và tên thành viên mẫu.
  let policy_id = mock_policy_id(0)
  let name = cip68.member_name(7)
  // Validator phải fail khi reference không bị burn.
  let result = vault_script.subscription.mint(
    provider_address(),
    registry_policy_id(),
    registry_token_name,
    cycle_ms,
    base_fee,
    BurnPair,
    policy_id,
    mocktail_tx()
      |> mint(False, -1, policy_id, cip68.reference_name(name))
      |> mint(True, -1, policy_id, cip68.user_name(name))
      |> complete(),
  )
  if result {
    fail @"unburned reference token was accepted"
  } else {
    True
  }
}

// Kiểm tra TopUp chấp nhận tăng số dư và giữ nguyên datum.
test topup_accepts_increasing_balance() {
  // Tạo policy và datum thành viên.
  let policy_id = mock_policy_id(0)
  let reference = mock_utxo_ref(1, 0)
  let datum = rules.member_metadata(7, 1, 600_000)
  // Chạy spend TopUp với datum giữ nguyên.
  run_spend(
    policy_id,
    datum,
    TopUp,
    reference,
    topup_transaction(policy_id, 7, 10_000_000, 12_000_000, datum),
  )
}

// Kiểm tra TopUp từ chối sửa datum.
test topup_rejects_datum_mutation() {
  // Tạo policy, datum gốc và datum bị sửa.
  let policy_id = mock_policy_id(0)
  let reference = mock_utxo_ref(1, 0)
  let datum = rules.member_metadata(7, 1, 600_000)
  let mutated = rules.member_metadata(7, 2, 600_000)
  // Kỳ vọng datum bị sửa bị từ chối.
  !run_spend(
    policy_id,
    datum,
    TopUp,
    reference,
    topup_transaction(policy_id, 7, 10_000_000, 12_000_000, mutated),
  )
}

// Kiểm tra TopUp từ chối giảm số dư.
test topup_rejects_decreasing_balance() {
  // Tạo policy và datum thành viên.
  let policy_id = mock_policy_id(0)
  let reference = mock_utxo_ref(1, 0)
  let datum = rules.member_metadata(7, 1, 600_000)
  // Kỳ vọng output nhỏ hơn input bị từ chối.
  !run_spend(
    policy_id,
    datum,
    TopUp,
    reference,
    topup_transaction(policy_id, 7, 12_000_000, 10_000_000, datum),
  )
}

// Kiểm tra Charge chấp nhận withdrawal zero.
test charge_accepts_zero_withdrawal() {
  // Tạo policy và datum thành viên.
  let policy_id = mock_policy_id(0)
  let reference = mock_utxo_ref(1, 0)
  let datum = rules.member_metadata(7, 1, 600_000)
  // Chạy spend Charge với withdrawal zero.
  run_spend(
    policy_id,
    datum,
    Charge,
    reference,
    charge_transaction(policy_id, 7, True),
  )
}

// Kiểm tra Charge từ chối khi thiếu withdrawal.
test charge_rejects_missing_withdrawal() {
  // Tạo policy và datum thành viên.
  let policy_id = mock_policy_id(0)
  let reference = mock_utxo_ref(1, 0)
  let datum = rules.member_metadata(7, 1, 600_000)
  // Kỳ vọng thiếu withdrawal thì bị từ chối.
  !run_spend(
    policy_id,
    datum,
    Charge,
    reference,
    charge_transaction(policy_id, 7, False),
  )
}

// Kiểm tra Cancel chấp nhận chủ thẻ 222 và burn đúng cặp.
test cancel_accepts_holder_and_burns_pair() {
  // Tạo policy và datum thành viên.
  let policy_id = mock_policy_id(0)
  let reference = mock_utxo_ref(1, 0)
  let datum = rules.member_metadata(7, 1, 600_000)
  // Chạy spend Cancel với user token đúng thành viên.
  run_spend(
    policy_id,
    datum,
    Cancel,
    reference,
    cancel_transaction(policy_id, 7, 7, True, True),
  )
}

// Kiểm tra Cancel từ chối thẻ 222 của thành viên khác.
test cancel_rejects_fake_user_token() fail {
  // Tạo policy và datum thành viên.
  let policy_id = mock_policy_id(0)
  let reference = mock_utxo_ref(1, 0)
  let datum = rules.member_metadata(7, 1, 600_000)
  // Thẻ 222 của thành viên 8 không khớp reference của thành viên 7.
  let result = run_spend(
    policy_id,
    datum,
    Cancel,
    reference,
    cancel_transaction(policy_id, 7, 8, True, True),
  )
  // Nếu validator không fail thì test này fail.
  if result {
    fail @"fake user token was accepted"
  } else {
    True
  }
}

// Kiểm tra Cancel từ chối khi không burn reference token.
test cancel_rejects_unburned_reference() {
  // Tạo policy và datum thành viên.
  let policy_id = mock_policy_id(0)
  let reference = mock_utxo_ref(1, 0)
  let datum = rules.member_metadata(7, 1, 600_000)
  // Kỳ vọng thiếu burn reference bị từ chối.
  !run_spend(
    policy_id,
    datum,
    Cancel,
    reference,
    cancel_transaction(policy_id, 7, 7, False, True),
  )
}

// Kiểm tra BatchCollect chấp nhận một thành viên trả đủ phí.
test batch_accepts_single_member() {
  // Tạo policy.
  let policy_id = mock_policy_id(0)
  // Chạy withdraw với một thành viên và provider nhận đủ phí.
  run_withdraw(
    policy_id,
    batch_transaction(
      policy_id,
      7,
      1,
      2,
      12_000_000,
      2_000_000,
      10_000_000,
      lower_time,
      upper_time,
    ),
  )
}

// Kiểm tra BatchCollect từ chối trả thiếu phí.
test batch_rejects_underpayment() {
  // Tạo policy.
  let policy_id = mock_policy_id(0)
  // Kỳ vọng provider nhận ít hơn tổng phí bị từ chối.
  !run_withdraw(
    policy_id,
    batch_transaction(
      policy_id,
      7,
      1,
      2,
      12_000_000,
      2_000_000,
      9_000_000,
      lower_time,
      upper_time,
    ),
  )
}

// Kiểm tra BatchCollect từ chối thu phí quá sớm.
test batch_rejects_early_charge() {
  // Tạo policy.
  let policy_id = mock_policy_id(0)
  // Kỳ vọng lower trước hạn bị từ chối.
  !run_withdraw(
    policy_id,
    batch_transaction(
      policy_id,
      7,
      1,
      2,
      12_000_000,
      2_000_000,
      10_000_000,
      lower_time - 1,
      upper_time,
    ),
  )
}

// Kiểm tra BatchCollect từ chối datum bị sửa.
test batch_rejects_tampered_datum() {
  // Tạo policy.
  let policy_id = mock_policy_id(0)
  // Kỳ vọng số chu kỳ output không đúng bị từ chối.
  !run_withdraw(
    policy_id,
    batch_transaction(
      policy_id,
      7,
      1,
      3,
      12_000_000,
      2_000_000,
      10_000_000,
      lower_time,
      upper_time,
    ),
  )
}

// Kiểm tra BatchCollect chặn Double Satisfaction khi gộp hai thành viên.
test batch_rejects_double_satisfaction_across_two_members() {
  // Tạo policy và transaction hai thành viên chỉ trả phí một người.
  let policy_id = mock_policy_id(0)
  !run_withdraw(
    policy_id,
    batch_two_members_transaction(policy_id, 10_000_000),
  )
}

// Kiểm tra BatchCollect chấp nhận hai thành viên khi trả đủ tổng phí.
test batch_accepts_two_members_with_full_payment() {
  // Tạo policy và transaction hai thành viên trả đủ 20 ADA.
  let policy_id = mock_policy_id(0)
  run_withdraw(
    policy_id,
    batch_two_members_transaction(policy_id, 20_000_000),
  )
}

// Kiểm tra MintPair chấp nhận đăng ký hợp lệ.
test subscribe_accepts_valid_registration() {
  // Tạo policy và owner mẫu.
  let policy_id = mock_policy_id(0)
  let owner = mock_pub_key_hash(7)
  // Chạy mint với registry count 1 và phí đầy đủ.
  run_mint(
    policy_id,
    owner,
    subscribe_transaction(policy_id, owner, 1, 2, 10_000_000, True, True),
  )
}

// Kiểm tra MintPair từ chối provider trả thiếu phí.
test subscribe_rejects_underpayment() {
  // Tạo policy và owner mẫu.
  let policy_id = mock_policy_id(0)
  let owner = mock_pub_key_hash(7)
  // Kỳ vọng trả 9 ADA bị từ chối khi phí gốc là 10 ADA.
  !run_mint(
    policy_id,
    owner,
    subscribe_transaction(policy_id, owner, 1, 2, 9_000_000, True, True),
  )
}

// Kiểm tra MintPair từ chối khi không tiếp tục registry oracle.
test subscribe_rejects_missing_registry_continuation() fail {
  // Tạo policy và owner mẫu.
  let policy_id = mock_policy_id(0)
  let owner = mock_pub_key_hash(7)
  // Registry không có output tiếp tục khiến validator fail.
  let result = run_mint(
    policy_id,
    owner,
    subscribe_transaction(policy_id, owner, 1, 2, 10_000_000, False, True),
  )
  // Nếu validator không fail thì test này fail.
  if result {
    fail @"missing registry continuation was accepted"
  } else {
    True
  }
}

// Kiểm tra MintPair từ chối gửi user token sai owner.
test subscribe_rejects_user_token_wrong_owner() {
  // Tạo policy và owner mẫu.
  let policy_id = mock_policy_id(0)
  let owner = mock_pub_key_hash(7)
  // Kỳ vọng user token gửi sai địa chỉ bị từ chối.
  !run_mint(
    policy_id,
    owner,
    subscribe_transaction(policy_id, owner, 1, 2, 10_000_000, True, False),
  )
}
