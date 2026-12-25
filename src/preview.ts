import { Recording } from './recording'

const dialog = document.querySelector<HTMLDialogElement>('#preview')!
const video = dialog.querySelector('video')!
const image = dialog.querySelector('img')!
const message = dialog.querySelector<HTMLElement>('#exportStatus')!
const progress = dialog.querySelector<HTMLElement>('#processing')!
const download = dialog.querySelector<HTMLButtonElement>('#download')!
const share = dialog.querySelector<HTMLButtonElement>('#share')!
const copy = dialog.querySelector<HTMLButtonElement>('#copy')!
const post = dialog.querySelector('textarea')!
const movie = dialog.querySelector<HTMLButtonElement>('#movie')!
const gif = dialog.querySelector<HTMLButtonElement>('#gif')!

export function preview(clip: Recording) {
  let movieURL = '', gifURL = ''
  let movieFile: File | undefined, gifFile: File | undefined
  let selected: File | undefined
  let closed = false
  const filename = 'punimochi-' + Date.now()
  const text = '画像をもちもちにしてみた！ #punimochi'
  const url = location.origin + location.pathname
  post.value = text + (location.protocol === 'https:' ? '\n' + url : '')
  post.hidden = true
  message.textContent = ''
  movie.hidden = true
  gif.hidden = false
  image.hidden = video.hidden = true
  share.hidden = true

  function pending(status: string) {
    progress.hidden = false
    progress.textContent = status
    movie.disabled = gif.disabled = download.disabled = share.disabled = true
    movie.setAttribute('aria-pressed', 'false')
    gif.setAttribute('aria-pressed', 'false')
  }

  function select(file: File) {
    const isVideo = file === movieFile
    selected = file
    message.textContent = ''
    progress.hidden = true
    video.hidden = !isVideo
    image.hidden = isVideo
    gif.disabled = movie.disabled = download.disabled = share.disabled = false
    movie.setAttribute('aria-pressed', String(isVideo))
    gif.setAttribute('aria-pressed', String(!isVideo))
    share.hidden = !navigator.canShare?.({ files: [file] })
    if (isVideo) void video.play().catch(() => { /* Native controls allow manual playback. */ })
    else video.pause()
  }

  async function showGif() {
    if (gifFile) return select(gifFile)
    video.pause()
    video.hidden = true
    pending('GIFを作成中…')
    try {
      const result = await clip.gif(value => {
        progress.textContent = 'GIFを作成中… ' + value + '%'
      })
      if (closed) return
      gifFile = new File([result], filename + '.gif', { type: result.type })
      image.src = gifURL = URL.createObjectURL(gifFile)
      select(gifFile)
    } catch {
      if (closed) return
      if (movieFile) select(movieFile)
      else progress.textContent = 'もう一度録画してみてね。'
      message.textContent = 'GIFを作成できませんでした。'
    }
  }

  pending('録画を準備中…')
  dialog.showModal()
  void clip.stop().then(blob => {
    if (closed) return
    if (!blob || !video.canPlayType(blob.type)) return showGif()
    const ext = blob.type === 'video/mp4' ? 'mp4' : 'webm'
    movieFile = new File([blob], filename + '.' + ext, { type: blob.type })
    movie.hidden = false
    movie.textContent = ext.toUpperCase()
    video.onerror = () => {
      if (closed) return
      movieFile = undefined
      movie.hidden = true
      if (!gif.disabled) void showGif()
    }
    video.src = movieURL = URL.createObjectURL(movieFile)
    select(movieFile)
  })

  movie.onclick = () => { if (movieFile) select(movieFile) }
  gif.onclick = showGif
  download.onclick = () => {
    if (!selected) return
    const link = document.createElement('a')
    link.href = selected === movieFile ? movieURL : gifURL
    link.download = selected.name
    link.target = '_blank'
    link.rel = 'noopener'
    document.body.append(link)
    link.click()
    link.remove()
    message.textContent = '保存先を確認してね。Xには保存したファイルを添付できます。'
  }
  share.onclick = async () => {
    if (!selected) return
    try {
      await navigator.share({ files: [selected], text: post.value })
    } catch (error) {
      if (!closed && !(error instanceof DOMException && error.name === 'AbortError')) {
        message.textContent = '共有できませんでした。保存してから投稿してね。'
      }
    }
  }
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(post.value)
      if (!closed) message.textContent = '投稿文をコピーしました。'
    } catch {
      if (closed) return
      post.hidden = false
      post.select()
      message.textContent = '下の投稿文を選択してコピーしてね。'
    }
  }
  dialog.onclose = () => {
    closed = true
    video.onerror = null
    video.pause()
    video.removeAttribute('src')
    video.load()
    image.removeAttribute('src')
    if (movieURL) URL.revokeObjectURL(movieURL)
    if (gifURL) URL.revokeObjectURL(gifURL)
    clip.dispose()
    movie.onclick = gif.onclick = download.onclick = share.onclick = copy.onclick = null
    dialog.onclose = null
  }
}
