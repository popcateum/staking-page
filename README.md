# Popcateum 검증자 예치 및 관리

하나의 브라우저 지갑에서 여러 검증자에게 **각 공개 예치 파일에 서명된 금액**을 예치하는 정적 웹 앱이다. React / TypeScript / Vite, ethers, Noble BLS를 사용한다. 네이티브 POP를 전송하므로 ERC-20 `approve`는 필요 없다. 거래마다 대상 계약과 금액을 확인한 후 지갑에서 서명한다.

기본 설정은 **Popcateum Mainnet**이다. 지갑의 체인 ID는 `1213`, 예치 서명의 genesis fork version은 `0x909ca700`이다. **BatchDepositV2를 배포하고 설정하면 32~2,048 POP의 서명된 예치를 최대 100개까지 한 거래로 전송한다.** 2,048 POP × 100개는 연결한 지갑 하나에서 총 204,800 POP와 가스비를 지불한다. V2 설정이 없는 기존 환경은 32 POP 항목만 BatchDeposit으로 묶고 나머지는 표준 예치 계약을 직접 호출한다. gpop이 해당 블록의 표준 계약 `DepositEvent`를 예치 요청(EIP-6110)으로 전달하고 비콘 체인이 대기열에서 처리한다. 신규 예치 화면은 연결된 지갑의 실행 RPC를 사용한다. 운영 키 생성과 Poprysm 실행 순서는 [운영 안내서](../gpop/popcorn/README.md)를 따른다.

| Popstar 운영 설정 | 값                                                                   |
| ----------------- | -------------------------------------------------------------------- |
| 표준 예치 계약    | `0x909ca70000000000000000000000000000000001`                         |
| 배치 예치 계약    | `0x909ca70000000000000000000000000000000002`                         |
| 설치 블록         | `8,905,000`                                                          |
| 정규 블록 해시    | `0x6daf425e50f48a5baafa733fea0742784f58e8147d72668eed8331f38e66863e` |
| 실행 RPC          | 연결한 지갑에서 선택한 Popcateum RPC                                 |

## Validator Actions

메인넷 설정에는 운영 비콘 노드에서 확인한 `beaconGenesisValidatorsRoot`가 들어 있다. 검증자에 등록된 출금 지갑을 연결하면 페이지가 비콘 API의 루트를 대조하고 해당 출금 주소의 검증자 목록을 표시한다. 검증자 키스토어나 니모닉을 입력할 필요가 없다.

| 작업        | 선택 및 결과                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 복리형 전환 | 출금 지갑에 연결된 활성 `0x01` 검증자를 개별 또는 전체 선택한다. 각 키의 출금 주소를 유지하면서 유효 잔액 상한을 2,048 POP으로 높인다. 전환은 영구적이다.                      |
| 추가 예치   | 출금 지갑을 연결하고 활성 `0x02` 검증자와 금액을 선택한다. 최소 1 POP, 소수점 9자리까지 지원한다. 지갑에서 예치 컨트랙트의 `deposit()`으로 원금을 보내며 가스비가 별도로 든다. |
| 부분 출금   | 활성 `0x02` 검증자에서 받을 POP을 입력한다. 최소 활성 잔액과 대기 중인 출금을 제외한 범위에서 최대 소수점 9자리까지 지원한다.                                                  |
| 전액 출금   | 검증자 하나를 선택하고 영구 종료를 확인한다. 거래에 보내는 금액은 프로토콜 요청 수수료이고 실제 잔액은 종료·출금 대기 후 등록 지갑으로 지급된다.                               |
| 검증자 통합 | 같은 출금 지갑이 관리하는 활성 `0x02` 대상 하나와 보내는 검증자들을 선택한다. 보내는 검증자는 종료된다. 각 공개키에 대해 수수료와 대상을 검토하고 지갑에서 개별 서명한다.      |

여러 키의 복리형 전환은 공개키 목록과 건당·총 요청 수수료를 한 화면에서 검토한다. **온체인 거래 한 건**은 출금 계정에 호환되는 EIP-7702 위임이 이미 있고 해당 계정이 ERC-7821 배치 실행을 지원할 때 사용할 수 있다. 이 경우 출금 계정이 자기 자신에게 거래 한 건을 보내고 각 키에 대해 통합 요청 컨트랙트를 호출한다. 페이지가 위임을 설치하지는 않는다.

**지갑 일괄 승인**은 Popcateum에서 EIP-5792 원자적 호출을 지원하는 지갑에 표시되며 온체인 거래 건수는 지갑이 결정한다. **검증자별 개별 거래**를 선택하면 키마다 서명을 요청하고 거절하거나 요율이 바뀌면 남은 요청을 멈춘다. **거래 상태 확인**으로 실행 영수증을 확인한 뒤 비콘 체인의 출금 자격이 실제로 바뀌었는지 확인한다.

추가 예치는 비콘의 현재 출금 자격과 최종 확정된 레지스트리의 기존 공개키를 확인한 뒤, 입력 금액으로 SSZ 예치 데이터 루트를 계산한다. 기존 검증자에 대한 Electra 추가 예치에는 새 BLS 서명이 필요 없어 무한원 인코딩을 사용한다. 신규 등록은 요청한 금액에 대한 검증자의 BLS 서명을 확인한다. 실행 거래가 확인되면 예치 이벤트를 대조하며, 검증자 잔액은 비콘 예치 대기열에서 처리된 뒤 반영된다. 대기 중에는 동일 금액을 다시 보낼 필요가 없다.

메인 화면의 새로고침은 읽기 전용이다. 서명 직전 비콘 상태, Popcateum 체인 이력, 활성 기간, 출금·통합 대기열, 계약 코드와 현재 수수료를 다시 검사한다. Fulu 리허설처럼 통합 한도가 0 POP이면 통합 요청을 차단한다. 지갑 거래 확인과 비콘 체인의 상태 변경 사이에는 지연이 있다. 지갑이 해시를 반환하기 전에 끊겼다면 같은 계정으로 다시 연결해 요청 내역에서 거래 해시를 대조한다. 전송된 거래가 없는 것을 지갑에서 확인한 경우에만 미전송 기록을 해제한다.

### 비콘 API 연결

메인넷의 `beaconApiUrl`은 `https://dataseed.popcateum.org/beacon-api`다. GitHub Pages에 배포한 `https://staking.popcateum.org` 출처에서 검증자 관리 화면이 이 주소를 직접 조회하므로 비콘 API의 CORS 설정에서 해당 출처를 허용해야 한다. localhost에서 실행한 Vite 개발·프리뷰 서버는 같은 공개 API로 조회를 중계한다. 리허설에서 `/beacon-api`를 사용하면 기본 대상은 `http://127.0.0.1:33500`이며, 서버 실행 시 `BEACON_REST_URL`로 바꿀 수 있다. `beaconGenesisValidatorsRoot`는 `GET /eth/v1/beacon/genesis`의 `data.genesis_validators_root`를 사용한다. 설정 생성 명령에서 `--beacon-api`, `--beacon-genesis-root`를 지정할 수 있다.

## 로컬 실행

Node.js 22.12 이상이 필요하다.

```bash
cd /Users/elixir/dev/project/popcateum/popcateum2-dev/deposit-page
npm ci
npm run dev
```

브라우저에서 `http://127.0.0.1:5173`을 연다. MetaMask 등 EIP-1193 브라우저 지갑을 지원하며 EIP-6963으로 여러 확장 지갑을 선택할 수 있다. WalletConnect/모바일 지갑 앱 연결은 이번 범위에 포함하지 않는다. 화면은 모바일 크기도 지원한다.

## 운영 설정

`public/network.json`을 그대로 사용하거나 아래 명령으로 생성한다. 예치 이력, 잔액, 가스, 거래 영수증은 연결된 지갑의 RPC를 통해 조회한다. 방문자 기기에서 실행 노드를 구동할 필요가 없다.

```bash
npm run config -- --network popstar --batch-v2 ~/Downloads/batch-v2.json
```

`--network popstar`는 [메인넷 계약과 포크 값](src/lib/popstar.json)을 사용한다. 지갑 연결 시 Popstar 블록 해시를 확인하고 예치 전에는 체인 ID, genesis, 설치 블록과 두 계약의 코드를 검증한다. 서명 직전에 계정과 체인 이력을 다시 확인한다.

선택 항목인 `--rpc URL`은 지갑에 Popcateum 네트워크가 등록되어 있지 않을 때 네트워크 추가를 제안하는 용도로 쓴다. 생략한 경우 사용자가 지갑에 네트워크를 직접 등록한 뒤 연결한다.

`--confirmations`는 거래 확정에 사용할 블록 수(기본 3), `--out`은 출력 파일 경로다. `--network popstar`로 설정을 다시 생성해도 메인넷 비콘 제네시스 검증자 루트가 포함된다. 리허설에서는 `--beacon-genesis-root`로 해당 비콘의 값을 지정할 수 있다.

### 직접 배포한 리허설 계약

거래로 설치한 계약은 기존 `npm run config -- --deposit DEPOSIT_MANIFEST --batch BATCH_MANIFEST --rpc URL --fork-version VERSION --out FILE` 형식을 사용한다. 두 manifest는 `phase: verified`여야 하며 페이지가 실제 배포 영수증도 검증한다. `--fork-version`을 생략하면 예치가 차단된다. 기존 리허설용 비콘 포트는 `BEACON_REST_URL=http://127.0.0.1:13500`으로 지정할 수 있다.

### BatchDepositV2 활성화

V2는 기존 표준 예치 계약을 호출하는 별도 계약이다. 기존 Popstar 주소·런타임이나 노드 설정을 교체하지 않는다. 현재 `public/network.json`에는 메인넷 블록 `9073545`에서 배포한 `0xB58274b42eC0e792a95dBF97a3Fdbdaa3485cE5b`가 설정되어 있다. 배포 거래는 `0x1bd73d9f23a2a792a47279ab1ca7f7ea245d26e55996cbbb7696397ac0a10d94`이며, 생성 코드·배포 영수증·런타임을 메인넷과 대조했다. 이 계약을 사용하려면 재배포할 필요 없이 사이트를 빌드해 게시한다. 설정을 다시 생성할 때 `--batch-v2`를 생략하면 V2 정보가 빠지므로 검증된 manifest를 함께 지정한다.

#### 로컬 페이지에서 MetaMask로 배포

```bash
cd /Users/elixir/dev/project/popcateum/popcateum2-dev/deposit-page
npm run deploy:local
```

MetaMask가 설치된 브라우저에서 **http://127.0.0.1:5181/deploy.html**을 연다.

1. **MetaMask 연결**을 누르고 배포 계정을 선택한다. 필요한 경우 Popcateum 네트워크 추가·전환을 지갑에서 승인한다.
2. **배포 내용 확인**으로 메인넷 이력, 기존 표준 예치 계약, 잔액, 예상 계약 주소와 가스비를 확인한다. 배포 송금액은 **0 POP**이며 계정에는 가스비만 필요하다.
3. **MetaMask에서 배포 승인**을 누르고 지갑에서 최종 승인한다. 검증된 V2 생성 바이트코드와 메인넷 표준 계약 주소를 그대로 사용한다.
4. 페이지가 3개 확인 블록과 배포 런타임을 검증하면 **배포 manifest 다운로드**로 `batch-v2.json`을 저장한다. 아래 명령으로 기존 설정 생성 절차에 반영한다.

```bash
npm run config -- --network popstar --batch-v2 ~/Downloads/batch-v2.json
npm run build
# 운영 사이트를 게시할 때 실행
npm run deploy
```

**network.json 다운로드**로 메인넷 기본 설정에 V2 정보를 합친 파일을 받을 수도 있다. 이 경우 `public/network.json`에 적용한다. 별도로 사용하던 RPC·확인 수·비콘 설정이 있다면 적용 전에 반영한다.

배포 페이지는 개발 서버의 loopback 주소에서만 동작하며, 기본 프로덕션 빌드에는 포함하지 않는다. 키나 니모닉을 입력받지 않고 MetaMask에 서명을 요청한다. 공개 배포 기록은 전송 요청 전에 localStorage에 저장한다. 같은 계정·주소·포트로 다시 접속하면 복구되며, 응답 유실 시 MetaMask 활동 기록의 거래 해시로 확인한다. 기존 기록이 있으면 새 배포를 막고, 명시적인 거절 또는 체인에서 확정된 실패만 재검토할 수 있다. 포트나 `localhost`/`127.0.0.1`을 바꾸면 브라우저 저장소가 달라지므로 복구할 때 같은 URL을 사용한다.

#### CLI에서 로컬 서명으로 배포

```bash
# deposit-page에서 실행: V1/V2 산출물 생성 및 검증
npm run contracts:build
cd ../deposit-contracts
npm run build
# 운영 체인에 V2 배포. 배포 계정의 가스비와 로컬 서명이 필요하다.
POP_RPC_URL=https://dataseed.popcateum.org npm run deploy:v2

cd ../deposit-page
npm run config -- --network popstar --batch-v2 ../deposit-contracts/deployments/1213/<DEPLOYER>/batch-v2.json
npm run build
```

배포 도구는 확인된 주소·런타임 해시·배포 블록·거래 해시를 manifest로 저장한다. `--batch-v2`는 같은 표준 계약을 대상으로 하는 검증된 V2 manifest만 받는다. 리허설에서도 기존 `--deposit`·`--batch` 옵션에 `--batch-v2`를 추가할 수 있다. 설정을 다시 생성할 때에도 이 옵션을 전달한다. 사이트 게시에는 기존 GitHub Pages 배포 절차를 사용한다.

페이지는 `network.json`의 선택 항목 `batchV2`에 저장된 `address`, `deploymentBlock`, `deploymentBlockHash`, `deploymentTxHash`를 읽는다. 예치 검토와 서명 직전에 V2의 전체 런타임·표준 계약 대상·성공한 정규 체인 배포 영수증·확인 수를 대조한다. 기존 V1/직접 예치 기록의 저장 키는 유지하며, 새 기록에는 사용한 V2 배포 정보를 함께 저장하므로 이후 설정이 바뀌어도 원래 거래를 확인한다.

## 3. validator 데이터와 예치

1. 최종 Popcateum genesis fork version에 맞게 **외부의 validator 키 생성 도구**에서 키와 공개 `deposit_data*.json`을 생성한다. 페이지는 키를 생성하거나 보관하지 않는다. Ethereum mainnet 기본값으로 만든 서명을 재사용하지 않는다.
2. 검증자마다 서로 다른 BLS 공개키와 서명된 예치 데이터가 필요하다. funding 지갑은 하나여도 된다. 출금 주소가 funding 지갑과 다를 수 있으므로 각각 검토한다.
3. 페이지에서 지갑 연결 후 공개 JSON을 선택한다. 1~20개 파일, 파일당 2 MB, 총 1~100개 validator를 지원한다. 각 파일은 배열이며 `pubkey`, `withdrawal_credentials`, `signature`, `deposit_data_root`, `deposit_message_root`, `amount`, `fork_version`을 포함한다. `amount`는 정수 gwei다. 예를 들어 64 POP은 `64000000000`이다.
4. 브라우저 worker에서 파일 금액으로 SSZ 루트와 BLS 서명을 검증하고 포크 도메인과 중복 공개키를 확인한다. 신규 예치 화면은 `0x00`·`0x01`은 32 POP, `0x02`는 32~2,048 POP을 지원한다.
5. validator를 선택하고 **예치 내용 확인**을 누른다. 메인넷에서는 지갑 RPC의 최신 블록이 Prague 전환 높이(`9,005,834`)에 도달했고 실행 요청 해시(`requestsHash`)를 제공하는지 확인한다. 표준 계약 배포 블록부터 전체 DepositEvent 이력을 1,000블록 구간으로 조회해 중복 예치를 차단하고 잔액과 가스비를 계산한다.
6. 선택한 검증자의 예치 총액과 거래 수를 확인한다. V2가 설정되면 금액이 섞여 있어도 최대 100개를 한 거래로 전송한다. 기존 설정에서는 32 POP 항목을 먼저 한 거래로 묶고 나머지는 파일 순서대로 한 건씩 전송한다. 매 거래의 출금 주소·금액·수수료를 검토하고 지갑에서 서명한 뒤 **거래 결과 확인**을 누른다. 가스 한도는 추정값에 20% 여유를 주며 거래당 16,777,216 또는 블록 한도 90%를 넘으면 검증자 수를 줄이도록 안내한다.
7. **거래 결과 확인**으로 정규 체인의 영수증·확인 블록 수·모든 예치 이벤트를 확인한다. 검증자 등록과 활성화 에포크는 비콘 체인에서 공개키로 조회한다. Electra 이전 거래도 기존 기록으로 조회할 수 있다. Fulu 전환까지 비콘에 반영되지 않은 예치금은 같은 키에 새로 송금해도 복구되지 않는다.

BatchDeposit과 BatchDepositV2는 한 호출의 전부가 성공하거나 전부 revert된다. 실패한 거래의 gas는 소비될 수 있다. **각 배치 계약의 중복 차단은 해당 계약을 거친 공개키에 한정된다.** 페이지는 표준 계약의 전체 예치 이력을 조회해 V1·V2·직접 예치를 함께 확인한다. 다른 곳에서 동시에 전송된 예치까지 원자적으로 방지하지는 못하므로 같은 키를 여러 페이지/도구에서 동시에 예치하지 않는다. 단일 실행 거래의 확인과 비콘 대기열의 검증자 활성화는 별개다.

예치금은 표준 계약으로 전달된다. 두 계약 모두 임의 환불 기능이 없다. 출금은 비콘 체인의 출금 규칙을 따른다.

## 4. 거래 복구와 정적 배포

전송 요청 **전에** 브라우저 localStorage에 공개 예치 데이터를 기록하고 해시를 받으면 추가 저장한다. 같은 origin의 다른 탭은 Web Locks로 전송을 직렬화한다. 새로고침 후 같은 지갑을 연결하면 가장 최근 거래가 복구된다. 기록에는 개인키가 없으며 공개키·출금 자격·서명·계정·해시가 있다. 완료 기록은 다음 거래 전에 **기록 저장**으로 내려받을 수 있다. 여러 거래를 진행하다 새로고침한 경우 현재 거래를 확인하고 원본 파일을 다시 올리면 남은 공개키가 선택된다.

- 미확인 거래가 있으면 신규 전송을 차단한다. 지갑에서 거절하면(`4001`) 해당 요청을 취소하고 직전 거래 기록을 복원한다.
- 전송 응답이 사라졌다면 지갑의 활동 기록에서 거래 해시를 찾아 입력한다. 원 요청의 sender·target·value·calldata와 일치하는 거래만 인정한다. 취소 거래나 다른 calldata는 예치 성공으로 인정하지 않는다.
- 거래가 드롭되었거나 취소/대체되어 원 예치 receipt가 없다면 자동 재시도 기능은 없다. 운영자가 지갑의 pending nonce, 대체 거래, 표준 예치 이력까지 확인해야 한다. 확인 전 localStorage를 지우거나 다른 브라우저에서 재전송하지 않는다.
- 동일 브라우저 origin의 기록만 복구한다. 다른 장치·origin·저장소 삭제를 아우르는 전역 중복 방지 서비스는 아니다.

```bash
npm run build
npm run preview -- --port 4173
```

배포 산출물은 `dist/` 전체다. Web Locks는 HTTPS 또는 localhost에서 사용한다. 새 지갑에 네트워크 추가를 제안하려면 사용자가 접근할 수 있는 HTTPS 실행 RPC를 설정한다.

배포 후 설정만 바꿀 경우 `dist/network.json`을 바꾸거나 `public/network.json` 수정 후 다시 빌드한다. `network.json`은 오래 캐시하지 않도록 제공한다. 라이브러리는 로컬 번들에 포함되며 외부 CDN 스크립트·폰트를 사용하지 않는다.

### GitHub Pages 배포

배포 주소는 **https://staking.popcateum.org**다. Node.js 22.12 이상과 Git이 필요하며, `origin` 저장소(`https://github.com/popcateum/staking-page.git`)에 push할 수 있도록 Git 인증이 설정되어 있어야 한다.

```bash
npm ci
npm run deploy
```

`predeploy`가 타입 검사와 프로덕션 빌드를 실행한 뒤, `gh-pages`가 `dist/` 전체를 `origin`의 `gh-pages` 브랜치에 커밋하고 push한다. 빌드가 실패하면 배포하지 않는다. 현재 소스 브랜치는 전환하거나 커밋하지 않는다. `public/CNAME`은 빌드에 복사되어 매 배포마다 도메인이 유지되며, `--nojekyll`은 배포 브랜치에 `.nojekyll`을 생성한다. 설정을 바꿀 때는 `public/network.json`을 수정한 뒤 다시 `npm run deploy`한다.

최초 배포 시 GitHub와 DNS에 다음 설정을 한 번 적용한다.

1. 첫 `npm run deploy`로 원격 `gh-pages` 브랜치를 생성한다.
2. 저장소 **Settings → Pages → Build and deployment**에서 **Deploy from a branch**, **gh-pages**, **/ (root)**를 선택하고 저장한다.
3. 같은 화면의 **Custom domain**에 `staking.popcateum.org`를 입력하고 저장한다.
4. `popcateum.org` DNS에 **CNAME** 레코드 `staking` → `popcateum.github.io`를 추가한다. 값에 `https://`나 저장소 경로를 넣지 않는다.
5. DNS 확인과 인증서 발급이 끝나면 Pages의 **Enforce HTTPS**를 활성화한다.

이후에는 `npm run deploy`만 실행하면 된다. GitHub의 Pages 배포 작업이 완료된 후 사이트에 반영된다. GitHub Pages에서는 Vite 프록시가 실행되지 않으므로 공개 비콘 API의 HTTPS 주소와 CORS 설정을 유지한다.

설정 참고: [GitHub Pages 게시 브랜치](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site), [커스텀 도메인](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site).

## 검증 / 개발

```bash
npm run contracts:check
npm test
npm run test:contracts
npx playwright install chromium
npm run test:e2e
npm run build
npm audit

cd ../go-popcateum
GPOP_BINARY="$PWD/build/bin/gpop" GOTOOLCHAIN=go1.20.14 \
  go test ./contracts/deposit ./contracts/batch ./cmd/depositctl -count=1
```

`test:contracts`는 `../deposit-contracts`에서 설치한 Anvil을 사용한다. 표준 계약과 V2를 로컬에 배포해 100 × 2,048 POP, 금액 혼합, 잘못된 입력·총액·중복 키·런타임 변경, 마지막 항목 실패 시 전체 롤백을 검사한다. 실제 메인넷 상태를 읽어 복제한 환경에서도 같은 테스트를 실행할 수 있다. 테스트 거래는 localhost에서만 실행한다.

```bash
# deposit-contracts의 npm run build를 먼저 실행한다.
POP_FORK_RPC=https://dataseed.popcateum.org POP_FORK_BLOCK=9073252 npm run test:contracts
```

복제 환경에서는 V2 배포 도구의 manifest 생성과 재실행 복구도 검사한다. 2026-12-08 검증 결과, 100 × 2,048 POP의 사용 가스는 5,604,219, 추정 가스에 20%를 더한 전송 한도는 6,725,686이었다. 실제 입력·체인 상태에 따라 달라지므로 전송 시 다시 추정한다. 브라우저 테스트는 100개의 서명 검증, 단일 지갑 요청, 총액·calldata, 새로고침/응답 유실 복구, V2 도입 전 거래의 확인을 검사한다.

Go 테스트는 Berlin/London에서 atomic rollback·금액·중복·immutable runtime을 검증하고, 별도 임시 PoW 체인에서 두 계약 배포·manifest 재검증을 수행한다. BLS 테스트는 과거 외부 도구가 생성한 공개 서명도 대조한다. Playwright는 지갑과 RPC를 모의해 화면·단일 거래·잘못된 코드/중복 차단·응답 유실 복구를 확인한다. 실제 mainnet 지갑/비콘 활성화까지 검증했다는 뜻은 아니다.

Solidity 소스를 변경한 경우 `npm run contracts:build`로 산출물을 재생성한다. V1은 Go와 웹, V2는 `deposit-contracts/artifacts`와 웹의 산출물을 맞춘다. V2 원본은 `../deposit-contracts/foundry/BatchDepositV2.sol`이다. 배포 도구의 V2 산출물 체크섬도 재검토해 갱신해야 한다. solc 0.8.19, optimizer 200, EVM London으로 고정했으며 Shanghai `PUSH0`를 요구하지 않는다. 테스트용 fork·공개 데이터는 운영 설정으로 사용하지 않는다.
