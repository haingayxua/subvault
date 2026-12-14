// Import danh sách để lọc, đếm và kiểm tra phần tử.
use aiken/collection/dict
// Import dictionary để đọc token mint theo policy.
use aiken/collection/list
// Import loại khóa xác minh owner.
use aiken/crypto.{VerificationKeyHash}
// Import kiểu Finite để yêu cầu validity range có cận rõ ràng.
use aiken/interval.{Finite}
// Import thao tác bytearray để kiểm tra tiền tố token.
use aiken/primitive/bytearray
// Import module address để tạo địa chỉ script.
use cardano/address
// Import kiểu address, credential và script.
use cardano/address.{Address, Credential, Script, VerificationKey}
// Import các hàm đọc asset và flatten value.
use cardano/assets.{PolicyId, flatten, lovelace_of, quantity_of, tokens}
// Import certificate và loại đăng ký credential.
use cardano/certificate.{Certificate, RegisterCredential}
// Import các kiểu transaction và hàm tìm input.
use cardano/transaction.{
  Input, InlineDatum, Output, OutputReference, Transaction, find_input,
}
// Import các hàm tạo và kiểm tra tên CIP68.
use subvault/cip68
// Import các quy tắc nghiệp vụ dùng chung.
use subvault/rules
// Import các redeemer và datum của Subvault.
use subvault/types.{
  BatchCollect, BatchRedeemer, BurnPair, CIP68, Cancel, Charge, MintPair,
  MintRedeemer, TopUp, VaultRedeemer,
}

// Validator subscription nhận tham số registry, chu kỳ và phí gốc tại thời điểm biên dịch.
validator subscription(
  // Địa chỉ nhận phí của provider.
  provider_address: Address,
  // Policy của registry token (oracle số đếm thành viên).
  registry_policy: PolicyId,
  // Tên registry token được truyền khi biên dịch.
  registry_token_name: ByteArray,
  // Độ dài một chu kỳ thanh toán tính bằng mili giây.
  cycle_milliseconds: Int,
  // Mức phí gốc của chu kỳ đầu.
  base_fee: Int,
) {
  // Nhánh mint xử lý việc mint hoặc burn cặp token thành viên CIP68.
  mint(
    redeemer: MintRedeemer,
    policy_id: PolicyId,
    transaction: Transaction,
  ) {
    // Phân loại hành động mint theo redeemer.
    when redeemer is {
      MintPair { owner } ->
        // Đăng ký thành viên chỉ chạy logic xác thực một lần duy nhất ở đây.
        valid_subscription(
          provider_address,
          registry_policy,
          registry_token_name,
          cycle_milliseconds,
          base_fee,
          policy_id,
          owner,
          transaction,
        )
      // BurnPair yêu cầu burn đúng cặp reference/user token.
      BurnPair -> valid_pair_burn(policy_id, transaction)
    }
  }

  // Nhánh spend xử lý các thao tác trên vault thành viên.
  spend(
    datum_opt: Option<CIP68>,
    redeemer: VaultRedeemer,
    output_reference: OutputReference,
    transaction: Transaction,
  ) {
    // Yêu cầu UTxO chi tiêu phải có datum CIP68.
    expect Some(_datum) = datum_opt
    // Tìm input hiện tại bằng output reference để xác định chính xác UTxO.
    expect Some(own_input) =
      find_input(transaction.inputs, output_reference)
    // Lấy policy của vault từ payment credential của UTxO.
    expect Script(policy_id) = own_input.output.address.payment_credential

    // Chỉ còn các hành động trên vault thành viên.
    when redeemer is {
      TopUp -> valid_top_up(own_input, policy_id, transaction)
      Charge -> valid_charge_request(own_input, policy_id, transaction)
      Cancel -> valid_cancel(own_input, policy_id, transaction)
    }
  }

  // Xử lý withdrawal bằng chứng để kích hoạt thu phí hàng loạt.
  withdraw(
    // Redeemer xác định loại thao tác batch.
    redeemer: BatchRedeemer,
    // Credential của withdrawal script.
    credential: Credential,
    // Transaction chứa các vault cần thu phí.
    transaction: Transaction,
  ) {
    // Chỉ chấp nhận redeemer BatchCollect.
    let BatchCollect = redeemer
    // Chỉ cho phép withdrawal từ script, không cho verification key.
    when credential is {
      // Kiểm tra batch thu phí bằng script hash.
      Script(script_hash) ->
        valid_batch(
          provider_address,
          script_hash,
          credential,
          transaction,
          cycle_milliseconds,
          base_fee,
        )
      // Từ chối withdrawal bằng khóa xác minh.
      VerificationKey(_) -> False
    }
  }

  // Kiểm tra đăng ký credential của script.
  publish(_redeemer: Data, certificate: Certificate, transaction: Transaction) {
    // Chỉ provider sở hữu khóa xác minh mới được phép publish.
    expect VerificationKey(provider_key) = provider_address.payment_credential
    // Chỉ chấp nhận đăng ký credential script.
    when certificate is {
      // Yêu cầu provider ký transaction đăng ký.
      RegisterCredential { credential: Script(_), .. } ->
        list.has(transaction.extra_signatories, provider_key)
      // Từ chối mọi loại certificate khác.
      _ -> False
    }
  }

  // Từ chối mọi entrypoint không được validator hỗ trợ.
  else(_) {
    fail
  }
}

// Xác thực transaction đăng ký thành viên mới.
fn valid_subscription(
  provider_address: Address,
  registry_policy: PolicyId,
  registry_token_name: ByteArray,
  cycle_milliseconds: Int,
  base_fee: Int,
  membership_policy: PolicyId,
  owner: VerificationKeyHash,
  transaction: Transaction,
) -> Bool {
  // Tạo địa chỉ script của membership policy.
  let script_address = address.from_script(membership_policy)
  // Tạo địa chỉ script của registry oracle.
  let registry_address = address.from_script(registry_policy)
  // Tìm input registry thuộc script oracle và chứa đúng một registry token.
  let registry_inputs = list.filter(transaction.inputs, fn(input) {
    input.output.address == registry_address
      && quantity_of(
        input.output.value,
        registry_policy,
        registry_token_name,
      ) == 1
  })

  // Bắt buộc có đúng một input registry.
  expect [registry_input] = registry_inputs
  // Đọc datum inline của registry input.
  expect InlineDatum(registry_data) = registry_input.output.datum
  // Registry datum chỉ lưu số đếm dưới dạng Int.
  expect next_id: Int = registry_data

  // Lấy cận dưới của validity range.
  let lower = transaction.validity_range.lower_bound
  // Lấy cận trên của validity range.
  let upper = transaction.validity_range.upper_bound
  // Yêu cầu cận dưới là thời điểm hữu hạn.
  expect Finite(start) = lower.bound_type
  // Yêu cầu cận trên là thời điểm hữu hạn.
  expect Finite(end) = upper.bound_type
  // Tính thời điểm thu phí đầu tiên từ cận trên và chu kỳ tham số.
  let due = rules.next_due_time(end, cycle_milliseconds)
  // Tạo datum thành viên mong đợi (không còn owner/kind/tier/discount).
  let expected_member = rules.member_metadata(next_id, 1, due)

  // Tìm output registry tiếp tục thuộc script oracle.
  let registry_outputs = list.filter(transaction.outputs, fn(output) {
    output.address == registry_address
      && quantity_of(
        output.value,
        registry_policy,
        registry_token_name,
      ) == 1
  })
  // Bắt buộc có đúng một output registry.
  expect [registry_output] = registry_outputs
  // Đọc datum inline của registry output.
  expect InlineDatum(next_registry_data) = registry_output.datum
  // Output registry cũng chỉ lưu số đếm Int.
  expect next_registry_count: Int = next_registry_data

  // Tạo tên asset của thành viên mới.
  let member_asset_name = cip68.member_name(next_id)
  // Tạo tên token reference CIP68.
  let reference_asset = cip68.reference_name(member_asset_name)
  // Tạo tên token user CIP68.
  let user_asset = cip68.user_name(member_asset_name)
  // Tìm output vault chứa reference token của thành viên.
  let member_outputs = list.filter(transaction.outputs, fn(output) {
    output.address == script_address
      && quantity_of(output.value, membership_policy, reference_asset) == 1
  })
  // Bắt buộc có đúng một output vault thành viên.
  expect [member_output] = member_outputs
  // Đọc datum inline của vault thành viên.
  expect InlineDatum(member_data) = member_output.datum
  // Ép kiểu datum thành viên.
  expect member: CIP68 = member_data

  // Lấy danh sách token membership được mint.
  let minted_membership_tokens =
    tokens(transaction.mint, membership_policy) |> dict.to_pairs
  // Kiểm tra có output user token gửi đúng owner.
  let valid_owner_token_output = list.any(transaction.outputs, fn(output) {
    quantity_of(output.value, membership_policy, user_asset) == 1
      && output.address.payment_credential == VerificationKey(owner)
  })
  // Tính tổng ADA provider nhận từ transaction.
  let provider_paid =
    output_lovelace_to(transaction.outputs, provider_address)

  // Yêu cầu toàn bộ điều kiện đăng ký đều hợp lệ.
  and {
    // Đúng một registry input và một registry output.
    list.length(registry_inputs) == 1,
    list.length(registry_outputs) == 1,
    // Số đếm registry tăng đúng một đơn vị.
    next_registry_count == next_id + 1,
    // Registry output giữ đủ ADA và chỉ có ADA + registry asset.
    list.length(flatten(registry_output.value)) == 2,
    lovelace_of(registry_output.value)
      >= lovelace_of(registry_input.output.value),
    // Chỉ mint đúng hai token reference/user.
    list.length(minted_membership_tokens) == 2,
    quantity_of(transaction.mint, membership_policy, reference_asset) == 1,
    quantity_of(transaction.mint, membership_policy, user_asset) == 1,
    // Cửa sổ thời gian hợp lệ và đúng biên.
    rules.valid_time_window(start, end, 0),
    lower.is_inclusive,
    !upper.is_inclusive,
    // Owner phải ký giao dịch đăng ký.
    list.has(transaction.extra_signatories, owner),
    // Vault thành viên chỉ chứa ADA + reference token và giữ đủ ADA.
    list.length(member_outputs) == 1,
    member_output.address == script_address,
    list.length(flatten(member_output.value)) == 2,
    lovelace_of(member_output.value) >= rules.minimum_vault_lovelace,
    // Datum thành viên phải khớp chính xác.
    member == expected_member,
    // Cặp token phải khớp CIP68.
    cip68.is_matching_pair(reference_asset, user_asset),
    // User token phải được gửi cho owner.
    valid_owner_token_output,
    // Provider phải nhận tối thiểu phí kỳ đầu (cho phép change).
    rules.subscription_fee_covers_base(base_fee, provider_paid),
  }
}

// Xác thực việc burn cặp token CIP68.
fn valid_pair_burn(policy_id: PolicyId, transaction: Transaction) -> Bool {
  // Lấy danh sách token trong policy đang được mint/burn.
  let burned = tokens(transaction.mint, policy_id) |> dict.to_pairs
  // Lọc các reference token bị burn đúng một đơn vị.
  let reference_names = list.filter(burned, fn(Pair(name, quantity)) {
    bytearray.starts_with(name, cip68.prefix_100) && quantity == -1
  })
  // Lọc các user token bị burn đúng một đơn vị.
  let user_names = list.filter(burned, fn(Pair(name, quantity)) {
    bytearray.starts_with(name, cip68.prefix_222) && quantity == -1
  })
  // Bắt buộc có đúng một reference token bị burn.
  expect [Pair(reference_name, -1)] = reference_names
  // Bắt buộc có đúng một user token bị burn.
  expect [Pair(user_name, -1)] = user_names
  // Chỉ cho phép burn đúng cặp token khớp nhau.
  list.length(burned) == 2
    && cip68.is_matching_pair(reference_name, user_name)
}

// Xác thực việc nạp thêm ADA vào vault thành viên.
fn valid_top_up(
  own_input: Input,
  policy_id: PolicyId,
  transaction: Transaction,
) -> Bool {
  // Bắt buộc input chứa đúng một reference token.
  expect [Pair(reference_name, 1)] =
    tokens(own_input.output.value, policy_id) |> dict.to_pairs
  // Đọc datum hiện tại của vault.
  expect InlineDatum(input_data) = own_input.output.datum
  // Ép kiểu datum input sang CIP68.
  expect input_datum: CIP68 = input_data
  // Tìm output tiếp tục của cùng vault.
  let continuing_outputs = list.filter(transaction.outputs, fn(output) {
    output.address == own_input.output.address
      && quantity_of(output.value, policy_id, reference_name) == 1
  })
  // Bắt buộc có đúng một output tiếp tục.
  expect [continuing_output] = continuing_outputs
  // Đọc datum của output tiếp tục.
  expect InlineDatum(output_data) = continuing_output.datum
  // Ép kiểu datum output sang CIP68.
  expect output_datum: CIP68 = output_data
  // Yêu cầu top-up giữ nguyên datum và tăng số ADA.
  and {
    is_member_input(own_input, policy_id),
    list.count(
      transaction.inputs,
      fn(input) { is_member_input(input, policy_id) },
    ) == 1,
    list.length(continuing_outputs) == 1,
    output_datum == input_datum,
    list.length(flatten(continuing_output.value)) == 2,
    lovelace_of(continuing_output.value) > lovelace_of(own_input.output.value),
    lovelace_of(continuing_output.value) >= rules.minimum_vault_lovelace,
    list.length(tokens(transaction.mint, policy_id) |> dict.to_pairs) == 0,
  }
}

// Xác thực yêu cầu thu phí của một vault thành viên.
fn valid_charge_request(
  own_input: Input,
  policy_id: PolicyId,
  transaction: Transaction,
) -> Bool {
  // Tạo credential script của membership policy.
  let credential = Script(policy_id)
  // Yêu cầu input là member và withdrawal zero kích hoạt batch.
  and {
    is_member_input(own_input, policy_id),
    has_zero_withdrawal(transaction, credential),
  }
}

// Xác thực việc hủy vault thành viên.
// Không ép VerificationKey/owner_refund: việc tiêu UTxO chứa token 222
// đã bảo đảm chữ ký của chủ sở hữu, và owner chủ động tạo giao dịch hoàn tiền.
fn valid_cancel(
  own_input: Input,
  policy_id: PolicyId,
  transaction: Transaction,
) -> Bool {
  // Bắt buộc input chứa đúng một reference token.
  expect [Pair(reference_name, 1)] =
    tokens(own_input.output.value, policy_id) |> dict.to_pairs
  // Tạo tên user token tương ứng từ reference token.
  let user_asset =
    cip68.user_name(bytearray.drop(reference_name, 4))
  // Tìm input chứa user token của owner.
  let user_inputs = list.filter(transaction.inputs, fn(input) {
    quantity_of(input.output.value, policy_id, user_asset) == 1
  })
  // Bắt buộc có đúng một user input chứa thẻ 222.
  expect [_user_input] = user_inputs
  // Tìm output tiếp tục của vault; cancel không được phép có output này.
  let continuing_outputs = list.filter(transaction.outputs, fn(output) {
    output.address == own_input.output.address
      && quantity_of(output.value, policy_id, reference_name) > 0
  })
  // Yêu cầu burn token và không tạo output vault tiếp tục.
  and {
    is_member_input(own_input, policy_id),
    list.count(
      transaction.inputs,
      fn(input) { is_member_input(input, policy_id) },
    ) == 1,
    cip68.is_matching_pair(reference_name, user_asset),
    quantity_of(transaction.mint, policy_id, reference_name) == -1,
    quantity_of(transaction.mint, policy_id, user_asset) == -1,
    list.length(user_inputs) == 1,
    list.length(continuing_outputs) == 0,
  }
}

// Xác thực transaction thu phí hàng loạt.
fn valid_batch(
  provider_address: Address,
  script_hash: PolicyId,
  credential: Credential,
  transaction: Transaction,
  cycle_milliseconds: Int,
  base_fee: Int,
) -> Bool {
  // Lấy khóa xác minh của provider.
  expect VerificationKey(provider_key) = provider_address.payment_credential
  // Duyệt input một lần duy nhất để đếm member, tính tổng phí và xác thực transition.
  let (member_count, total_fee, transitions_ok) =
    scan_member_charges(
      transaction.inputs,
      script_hash,
      transaction,
      cycle_milliseconds,
      base_fee,
    )
  // Tính tổng ADA provider nhận.
  let provider_paid = output_lovelace_to(transaction.outputs, provider_address)
  // Yêu cầu batch có ít nhất một member và mọi điều kiện thu phí đều đúng.
  and {
    has_zero_withdrawal(transaction, credential),
    member_count > 0,
    list.length(tokens(transaction.mint, script_hash) |> dict.to_pairs) == 0,
    list.has(transaction.extra_signatories, provider_key),
    transitions_ok,
    total_fee > 0,
    // Dùng >= để change ADA về provider không phá vỡ giao dịch.
    // Double Satisfaction vẫn bị chặn vì total_fee tính cho toàn bộ member input.
    provider_paid >= total_fee,
  }
}

// Duyệt một lần toàn bộ input, trả về (số member, tổng phí, trạng thái hợp lệ).
fn scan_member_charges(
  inputs: List<Input>,
  policy_id: PolicyId,
  transaction: Transaction,
  cycle_milliseconds: Int,
  base_fee: Int,
) -> (Int, Int, Bool) {
  when inputs is {
    // Danh sách rỗng: không có member, phí 0, hợp lệ.
    [] -> (0, 0, True)
    // Xử lý input đầu tiên và phần còn lại.
    [input, ..rest] -> {
      let (count, fee, ok) =
        scan_member_charges(
          rest,
          policy_id,
          transaction,
          cycle_milliseconds,
          base_fee,
        )
      // Chỉ kiểm tra transition nếu input là vault thành viên.
      if is_member_input(input, policy_id) {
        let (input_fee, input_ok) =
          charge_member(
            input,
            policy_id,
            transaction,
            cycle_milliseconds,
            base_fee,
          )
        (count + 1, fee + input_fee, ok && input_ok)
      } else {
        (count, fee, ok)
      }
    }
  }
}

// Xác thực transition datum và giảm ADA của một vault sau charge,
// đồng thời trả về phí đã thu của vault đó.
fn charge_member(
  own_input: Input,
  policy_id: PolicyId,
  transaction: Transaction,
  cycle_milliseconds: Int,
  base_fee: Int,
) -> (Int, Bool) {
  // Bắt buộc input chứa đúng một reference token.
  expect [Pair(reference_name, 1)] =
    tokens(own_input.output.value, policy_id) |> dict.to_pairs
  // Đọc datum trước charge.
  expect InlineDatum(input_data) = own_input.output.datum
  // Ép kiểu datum input.
  expect input_datum: CIP68 = input_data
  // Đọc ID thành viên.
  let member_id =
    rules.metadata_int(input_datum, #"6d656d6265725f6964")
  // Đọc số chu kỳ đã thanh toán.
  let paid_cycles =
    rules.metadata_int(input_datum, #"706169645f6379636c6573")
  // Tính phí của chu kỳ kế tiếp theo base fee tham số.
  let fee = rules.fee_for_next_cycle(base_fee, paid_cycles)
  // Tạo tên reference token mong đợi từ member ID.
  let expected_asset =
    cip68.reference_name(cip68.member_name(member_id))
  // Đọc cận dưới validity range.
  expect Finite(lower) = transaction.validity_range.lower_bound.bound_type
  // Đọc cận trên validity range.
  expect Finite(upper) = transaction.validity_range.upper_bound.bound_type
  // Tìm output tiếp tục của vault.
  let continuing_outputs = list.filter(transaction.outputs, fn(output) {
    output.address == own_input.output.address
      && quantity_of(output.value, policy_id, reference_name) == 1
  })
  // Bắt buộc có đúng một output tiếp tục.
  expect [continuing_output] = continuing_outputs
  // Đọc datum sau charge.
  expect InlineDatum(output_data) = continuing_output.datum
  // Ép kiểu datum output.
  expect output_datum: CIP68 = output_data
  // Yêu cầu token, datum, validity và số dư vault đều hợp lệ.
  (
    fee,
    and {
      is_member_input(own_input, policy_id),
      reference_name == expected_asset,
      rules.valid_charge_datum_transition(
        input_datum,
        output_datum,
        lower,
        upper,
        cycle_milliseconds,
      ),
      transaction.validity_range.lower_bound.is_inclusive,
      !transaction.validity_range.upper_bound.is_inclusive,
      list.length(continuing_outputs) == 1,
      list.length(flatten(continuing_output.value)) == 2,
      lovelace_of(continuing_output.value)
        == lovelace_of(own_input.output.value) - fee,
      lovelace_of(continuing_output.value) >= rules.minimum_vault_lovelace,
    },
  )
}

// Kiểm tra input có chứa reference token của thành viên.
fn is_member_input(input: Input, policy_id: PolicyId) -> Bool {
  // Lấy danh sách token trong policy của input.
  let own_tokens = tokens(input.output.value, policy_id) |> dict.to_pairs
  // Chỉ nhận token reference có số lượng đúng 1.
  list.any(own_tokens, fn(Pair(name, quantity)) {
    quantity == 1 && bytearray.starts_with(name, cip68.prefix_100)
  })
}

// Kiểm tra transaction có withdrawal bằng chứng với amount bằng 0.
fn has_zero_withdrawal(
  transaction: Transaction,
  credential: Credential,
) -> Bool {
  // Tìm cặp credential và amount phù hợp.
  list.any(transaction.withdrawals, fn(Pair(withdrawal_credential, amount)) {
    withdrawal_credential == credential && amount == 0
  })
}

// Tính tổng ADA trong các output gửi đến một địa chỉ.
fn output_lovelace_to(outputs: List<Output>, recipient: Address) -> Int {
  // Duyệt đệ quy từng output.
  when outputs is {
    // Không có output thì tổng bằng 0.
    [] -> 0
    // Cộng ADA của output phù hợp với tổng phần còn lại.
    [output, ..rest] ->
      (if output.address == recipient { lovelace_of(output.value) } else { 0 })
        + output_lovelace_to(rest, recipient)
  }
}
