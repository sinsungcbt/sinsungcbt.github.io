
let user=null, exam=null, questions=[], answers={}, idx=0, attemptId=null, timerHandle=null, endAt=null;
let submitting=false;

const $=id=>document.getElementById(id);

function show(id){
 ["loginView","homeView","examView","resultView"].forEach(x=>$(x).classList.add("hidden"));
 $(id).classList.remove("hidden");
}

function msg(id,t){
 $(id).textContent=t;
}

async function boot(){
 const {data}=await supabaseClient.auth.getSession();
 user=data.session?.user||null;

 if(user){
  const {data:profile}=await supabaseClient
   .from("profiles")
   .select("username")
   .eq("id",user.id)
   .single();

  show("homeView");
  $("watermark").textContent=profile?.username || "로그인 사용자";
 }else{
  show("loginView");
 }
}

$("loginBtn").onclick=async()=>{
 const username=$("username").value.trim();
 const password=$("password").value;

 const {data,error}=await supabaseClient.functions.invoke("username-auth",{
  body:{action:"login",username,password}
 });

 if(error || !data?.session){
  msg("loginMsg",data?.error || error?.message || "로그인에 실패했습니다.");
  return;
 }

 const {error:sessionError}=await supabaseClient.auth.setSession({
  access_token:data.session.access_token,
  refresh_token:data.session.refresh_token
 });

 if(sessionError){
  msg("loginMsg",sessionError.message);
  return;
 }

 user=(await supabaseClient.auth.getUser()).data.user;
 show("homeView");
 $("watermark").textContent=username;
};

$("signupBtn").onclick=async()=>{
 const username=$("username").value.trim();
 const password=$("password").value;

 const {data,error}=await supabaseClient.functions.invoke("username-auth",{
  body:{action:"signup",username,password}
 });

 if(error || !data?.session){
  msg("loginMsg",data?.error || error?.message || "회원가입에 실패했습니다.");
  return;
 }

 const {error:sessionError}=await supabaseClient.auth.setSession({
  access_token:data.session.access_token,
  refresh_token:data.session.refresh_token
 });

 if(sessionError){
  msg("loginMsg",sessionError.message);
  return;
 }

 user=(await supabaseClient.auth.getUser()).data.user;
 show("homeView");
 $("watermark").textContent=username;
};

$("logoutBtn").onclick=async()=>{
 await supabaseClient.auth.signOut();
 location.reload();
};

// 비공개 이미지의 임시 열람 주소 생성
async function getQuestionImageUrl(path){
 if(!path)return null;

 const {data,error}=await supabaseClient.storage
  .from("question-images")
  .createSignedUrl(path,3600);

 if(error){
  console.error("이미지 주소 생성 실패:",error.message);
  return null;
 }

 return data?.signedUrl||null;
}

// 시험 시작
$("startBtn").onclick=async()=>{
 const code=$("examCode").value.trim();

 if(!code){
  msg("homeMsg","시험 코드를 입력하세요.");
  return;
 }

 $("startBtn").disabled=true;
 msg("homeMsg","시험 정보를 확인하는 중...");

 const {data,error}=await supabaseClient.rpc("start_exam",{
  p_exam_code:code
 });

 $("startBtn").disabled=false;

 if(error){
  msg("homeMsg",error.message);
  return;
 }

 exam=data.exam;
 questions=data.questions||[];
 attemptId=data.attempt_id;
 idx=0;
 answers={};
 submitting=false;

 endAt=new Date(data.end_at).getTime();

 $("examTitle").textContent=exam.title;

 show("examView");
 render();
 startTimer();
};

// 문제 화면
async function render(){
 const q=questions[idx];

 if(!q)return;

 $("progress").textContent=`문제 ${idx+1} / ${questions.length}`;

 $("question").innerHTML=`
  <div class="quiz-text">Q. ${escapeHtml(q.question)}</div>
  <div id="questionImageArea"></div>
 `;

 $("options").innerHTML=q.options.map((o,i)=>`
  <label class="option">
   <input type="radio" name="choice" value="${i}"
    ${answers[q.id]===i?"checked":""}>
   ${i+1}. ${escapeHtml(o)}
  </label>
 `).join("");

 $("options").querySelectorAll("input").forEach(r=>{
  r.onchange=()=>answers[q.id]=Number(r.value);
 });

 $("prevBtn").disabled=idx===0;
 $("nextBtn").textContent=idx===questions.length-1?"제출":"다음 ➡";

 // 이미지 표시
 if(q.image_url){
  const imageArea=$("questionImageArea");
  imageArea.textContent="이미지를 불러오는 중...";

  const imageUrl=await getQuestionImageUrl(q.image_url);

  // 이미지 주소를 기다리는 동안 다른 문제로 이동했는지 확인
  if(!imageArea.isConnected || questions[idx]?.id!==q.id)return;

  if(imageUrl){
   imageArea.innerHTML=`
    <img src="${escapeHtml(imageUrl)}"
     alt="문제 이미지"
     style="display:block;max-width:100%;height:auto;margin:15px auto;border-radius:8px;">
   `;
  }else{
   imageArea.textContent="이미지를 불러오지 못했습니다.";
  }
 }
}

$("prevBtn").onclick=()=>{
 if(idx>0){
  idx--;
  render();
 }
};

$("nextBtn").onclick=()=>{
 if(idx<questions.length-1){
  idx++;
  render();
 }else{
  submitExam();
 }
};

$("submitBtn").onclick=submitExam;

// 결과 문제 한 개 표시
async function makeReviewItem(item,isCorrect){
 const imageUrl=await getQuestionImageUrl(item.image_url);

 return `
  <details class="review-question"
   style="padding:12px;margin:10px 0;border:1px solid #ddd;border-radius:8px;">

   <summary style="cursor:pointer;font-weight:bold;">
    ${escapeHtml(item.question)}
   </summary>

   ${imageUrl?`
    <img src="${escapeHtml(imageUrl)}"
     alt="문제 이미지"
     style="display:block;max-width:100%;height:auto;margin:12px auto;border-radius:8px;">
   `:""}

   <p>내 답: ${escapeHtml(item.user_answer||"미답안")}</p>

   <p style="color:green;font-weight:bold;">
    정답: ${escapeHtml(item.correct_answer)}
   </p>

   ${item.explanation?`
    <div style="background:#f3f5f7;padding:12px;border-radius:8px;margin-top:10px;">
     <b>해설</b>
     <p style="white-space:pre-wrap;">${escapeHtml(item.explanation)}</p>
    </div>
   `:`
    <p class="small">등록된 해설이 없습니다.</p>
   `}
  </details>
 `;
}

// 정답/오답별 과목 폴더 생성
async function makeReviewSection(title,items){
 const groups={};

 items.forEach(item=>{
  const subject=String(item.subject??"기타");
  if(!groups[subject])groups[subject]=[];
  groups[subject].push(item);
 });

 const subjects=Object.keys(groups).sort((a,b)=>{
  const na=Number(a),nb=Number(b);
  if(Number.isFinite(na)&&Number.isFinite(nb))return na-nb;
  return a.localeCompare(b);
 });

 let html=`
  <details open style="margin:15px 0;">
   <summary style="font-size:18px;font-weight:bold;cursor:pointer;">
    ${title} (${items.length}문제)
   </summary>
 `;

 for(const subject of subjects){
  html+=`
   <details style="margin:12px 0 12px 15px;">
    <summary style="cursor:pointer;font-weight:bold;">
     과목 ${escapeHtml(subject)} (${groups[subject].length}문제)
    </summary>
  `;

  for(const item of groups[subject]){
   html+=await makeReviewItem(item,title==="맞힌 문제");
  }

  html+="</details>";
 }

 html+="</details>";

 return html;
}

// 시험 제출
async function submitExam(){
 if(submitting)return;

 if(!confirm("시험을 제출하시겠습니까?"))return;

 submitting=true;
 $("submitBtn").disabled=true;
 $("nextBtn").disabled=true;

 clearInterval(timerHandle);

 const payload=Object.entries(answers).map(([question_id,choice_index])=>({
  question_id,
  choice_index
 }));

 const {data,error}=await supabaseClient.rpc("submit_exam",{
  p_attempt_id:attemptId,
  p_answers:payload
 });

 if(error){
  alert(error.message);
  submitting=false;
  $("submitBtn").disabled=false;
  $("nextBtn").disabled=false;
  return;
 }

 await showResults(data);
}

// 결과 화면
async function showResults(data){
 const corrects=data.corrects||[];
 const wrongs=data.wrongs||[];

 // 과목별 점수 계산
 const subjects={};

 [...corrects,...wrongs].forEach(item=>{
  const subject=String(item.subject??"기타");

  if(!subjects[subject]){
   subjects[subject]={total:0,correct:0};
  }

  subjects[subject].total++;
 });

 corrects.forEach(item=>{
  const subject=String(item.subject??"기타");
  subjects[subject].correct++;
 });

 const subjectNames=Object.keys(subjects).sort((a,b)=>{
  const na=Number(a),nb=Number(b);
  if(Number.isFinite(na)&&Number.isFinite(nb))return na-nb;
  return a.localeCompare(b);
 });

 let allSubjectsPass=true;

 let subjectHtml=`
  <div class="card">
   <h2>과목별 점수</h2>
 `;

 subjectNames.forEach(subject=>{
  const s=subjects[subject];
  const score=s.total
   ?Math.round(s.correct/s.total*100)
   :0;

  const passed=score>=40;

  if(!passed)allSubjectsPass=false;

  subjectHtml+=`
   <div style="padding:10px;margin:8px 0;border-bottom:1px solid #ddd;">
    <b>과목 ${escapeHtml(subject)}</b>
    <span style="float:right;font-weight:bold;">
     ${score}점
     <span style="color:${passed?"green":"red"}">
      ${passed?"합격":"불합격"}
     </span>
    </span>
    <p class="small">${s.correct} / ${s.total}문제 정답</p>
   </div>
  `;
 });

 subjectHtml+="</div>";

 const overallPass=data.score>=60;
 const finalPass=overallPass&&allSubjectsPass;

 let html=`
  <div class="card">
   <h2>최종 결과</h2>
   <div class="result">${data.score}점</div>
   <p class="${finalPass?"success":"danger"}"
    style="font-size:20px;font-weight:bold;">
    ${finalPass?"최종 합격":"최종 불합격"}
   </p>
   <p>총 ${data.total}문항 중 ${data.correct}문항 정답</p>
   <p>전체 합격 기준: 60점 이상</p>
   <p>과목별 합격 기준: 각 과목 40점 이상</p>
  </div>
 `;

 html+=subjectHtml;

 html+=await makeReviewSection("맞힌 문제",corrects);
 html+=await makeReviewSection("틀린 문제",wrongs);

 $("result").innerHTML=html;
 show("resultView");
 $("watermark").textContent="";
}

$("homeBtn").onclick=()=>{
 location.reload();
};

function startTimer(){
 clearInterval(timerHandle);
 updateTimer();
 timerHandle=setInterval(updateTimer,1000);
}

function updateTimer(){
 let sec=Math.max(0,Math.floor((endAt-Date.now())/1000));

 $("timer").textContent=
  `${String(Math.floor(sec/60)).padStart(2,"0")}:${String(sec%60).padStart(2,"0")}`;

 if(sec<=0){
  clearInterval(timerHandle);
  if(!submitting){
   alert("시험 시간이 종료되었습니다. 답안을 제출합니다.");
   // 시간 종료 시 확인창 없이 제출
   submitExamAutomatically();
  }
 }
}

async function submitExamAutomatically(){
 if(submitting)return;

 submitting=true;

 $("submitBtn").disabled=true;
 $("nextBtn").disabled=true;

 const payload=Object.entries(answers).map(([question_id,choice_index])=>({
  question_id,
  choice_index
 }));

 const {data,error}=await supabaseClient.rpc("submit_exam",{
  p_attempt_id:attemptId,
  p_answers:payload
 });

 if(error){
  alert(error.message);
  submitting=false;
  return;
 }

 await showResults(data);
}

function escapeHtml(s){
 return String(s??"").replace(/[&<>"']/g,m=>({
  "&":"&amp;",
  "<":"&lt;",
  ">":"&gt;",
  '"':"&quot;",
  "'":"&#039;"
 }[m]));
}

boot();
